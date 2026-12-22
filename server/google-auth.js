import { publicOrigin } from "./origin.js";
import {
  randomBytes,
  randomUUID,
  createHash,
  createPublicKey,
  verify,
} from "node:crypto";
import { db, transaction } from "./db.js";
import { digest, fail, issueToken, profileSchema } from "./auth.js";

db.exec(`CREATE TABLE IF NOT EXISTS google_identities(sub TEXT PRIMARY KEY,user_id TEXT NOT NULL UNIQUE REFERENCES users(id));
CREATE TABLE IF NOT EXISTS oauth_flows(state TEXT PRIMARY KEY,nonce TEXT NOT NULL,verifier TEXT NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS oauth_handoffs(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires INTEGER NOT NULL);`);
const random = () => randomBytes(32).toString("base64url");
export const googleEnabled = () =>
  !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
const callback = () => `${publicOrigin}/api/auth/google/callback`;
function cookieOptions() {
  return {
    httpOnly: true,
    secure: publicOrigin.startsWith("https:"),
    sameSite: "lax",
    path: "/api/auth/google",
    maxAge: 10 * 60000,
  };
}
function cookie(req, name) {
  const pair = (req.headers.cookie || "")
    .split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(name + "="));
  return pair ? pair.slice(name.length + 1) : "";
}
let cachedKeys = [],
  keysExpire = 0;
async function googleKeys() {
  if (Date.now() < keysExpire) return cachedKeys;
  const r = await fetch("https://www.googleapis.com/oauth2/v3/certs", {
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok)
    fail(
      "GOOGLE_UNAVAILABLE",
      "Google sign-in is temporarily unavailable",
      503,
    );
  const data = await r.json();
  cachedKeys = data.keys;
  keysExpire =
    Date.now() +
    Math.min(
      3600,
      Number(
        r.headers.get("cache-control")?.match(/max-age=(\d+)/)?.[1] || 300,
      ),
    ) *
      1000;
  return cachedKeys;
}

// Standard OIDC validation using Node's established signature-verification API.
// The key source is fixed to Google; no URL from an incoming token is followed.
export function validateGoogleIdToken(
  token,
  nonce,
  clientId,
  keys,
  now = Date.now(),
) {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) throw new Error();
    const header = JSON.parse(Buffer.from(parts[0], "base64url").toString());
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString());
    if (header.alg !== "RS256" || typeof header.kid !== "string")
      throw new Error();
    const jwk = keys.find(
      (k) =>
        k.kid === header.kid &&
        k.kty === "RSA" &&
        (!k.use || k.use === "sig") &&
        (!k.alg || k.alg === "RS256"),
    );
    if (
      !jwk ||
      !verify(
        "RSA-SHA256",
        Buffer.from(parts[0] + "." + parts[1]),
        createPublicKey({ key: jwk, format: "jwk" }),
        Buffer.from(parts[2], "base64url"),
      )
    )
      throw new Error();
    if (
      !["https://accounts.google.com", "accounts.google.com"].includes(
        claims.iss,
      )
    )
      throw new Error();
    const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (
      !audience.includes(clientId) ||
      (audience.length > 1 && claims.azp !== clientId) ||
      (claims.azp && claims.azp !== clientId)
    )
      throw new Error();
    const seconds = Math.floor(now / 1000);
    if (
      typeof claims.exp !== "number" ||
      claims.exp <= seconds ||
      typeof claims.iat !== "number" ||
      claims.iat > seconds + 60 ||
      claims.nonce !== nonce
    )
      throw new Error();
    if (
      typeof claims.sub !== "string" ||
      !claims.sub ||
      claims.sub.length > 255 ||
      claims.email_verified !== true ||
      typeof claims.email !== "string" ||
      !claims.email.includes("@")
    )
      throw new Error();
    return claims;
  } catch {
    fail("GOOGLE_INVALID_TOKEN", "Google identity verification failed", 401);
  }
}
export function userForGoogle(claims) {
  return transaction(() => {
    const linked = db
      .prepare("SELECT user_id FROM google_identities WHERE sub=?")
      .get(claims.sub);
    if (linked) return linked.user_id;
    const email = claims.email.toLowerCase();
    if (db.prepare("SELECT id FROM users WHERE email=?").get(email))
      fail(
        "GOOGLE_EMAIL_EXISTS",
        "An account already uses this email. Sign in with email/password; automatic account linking is disabled.",
        409,
      );
    const id = randomUUID();
    db.prepare("INSERT INTO users VALUES(?,?,?,?)").run(
      id,
      email,
      null,
      JSON.stringify(profileSchema.parse({})),
    );
    db.prepare("INSERT INTO google_identities VALUES(?,?)").run(claims.sub, id);
    return id;
  });
}

export function mountGoogleAuth(app, limiter) {
  app.get("/api/auth/providers", (req, res) =>
    res.json({ google: googleEnabled() }),
  );
  app.get("/api/auth/google/start", limiter, (req, res) => {
    if (!googleEnabled())
      fail(
        "GOOGLE_NOT_CONFIGURED",
        "Google sign-in is not configured. Use email/password or the demo.",
        503,
      );
    db.prepare("DELETE FROM oauth_flows WHERE expires<?").run(Date.now());
    const state = random(),
      nonce = random(),
      verifier = random();
    db.prepare("INSERT INTO oauth_flows VALUES(?,?,?,?)").run(
      digest(state),
      nonce,
      verifier,
      Date.now() + 10 * 60000,
    );
    res.cookie("drishatnt _oauth_state", state, cookieOptions());
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID,
      redirect_uri: callback(),
      response_type: "code",
      scope: "openid email",
      state,
      nonce,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      prompt: "select_account",
    }).toString();
    res.redirect(url.toString());
  });
  app.get("/api/auth/google/callback", limiter, async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      if (!googleEnabled())
        fail("GOOGLE_NOT_CONFIGURED", "Google is not configured", 503);
      const state = typeof req.query.state === "string" ? req.query.state : "";
      if (!state || state !== cookie(req, "drishatnt _oauth_state"))
        fail("GOOGLE_INVALID_STATE", "Sign-in state mismatch", 401);
      const flow = db
        .prepare("SELECT * FROM oauth_flows WHERE state=?")
        .get(digest(state));
      db.prepare("DELETE FROM oauth_flows WHERE state=?").run(digest(state));
      res.clearCookie("drishatnt _oauth_state", cookieOptions());
      if (
        !flow ||
        flow.expires < Date.now() ||
        req.query.error ||
        typeof req.query.code !== "string"
      )
        fail("GOOGLE_CANCELLED", "Sign-in cancelled or expired", 401);
      const response = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code: req.query.code,
          client_id: process.env.GOOGLE_CLIENT_ID,
          client_secret: process.env.GOOGLE_CLIENT_SECRET,
          redirect_uri: callback(),
          grant_type: "authorization_code",
          code_verifier: flow.verifier,
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok)
        fail("GOOGLE_EXCHANGE_FAILED", "Google code exchange failed", 401);
      const tokens = await response.json();
      let keys = await googleKeys();
      const kid = JSON.parse(
        Buffer.from(tokens.id_token.split(".")[0], "base64url").toString(),
      ).kid;
      if (!keys.some((k) => k.kid === kid)) {
        keysExpire = 0;
        keys = await googleKeys();
      }
      const claims = validateGoogleIdToken(
        tokens.id_token,
        flow.nonce,
        process.env.GOOGLE_CLIENT_ID,
        keys,
      );
      const userId = userForGoogle(claims),
        handoff = random();
      db.prepare("DELETE FROM oauth_handoffs WHERE expires<?").run(Date.now());
      db.prepare("INSERT INTO oauth_handoffs VALUES(?,?,?)").run(
        digest(handoff),
        userId,
        Date.now() + 60000,
      );
      res.cookie("drishatnt _oauth_handoff", handoff, {
        ...cookieOptions(),
        maxAge: 60000,
      });
      res.redirect("/?google=success");
    } catch (e) {
      res.clearCookie("drishatnt _oauth_state", cookieOptions());
      const code = ["GOOGLE_EMAIL_EXISTS", "GOOGLE_CANCELLED"].includes(e.code)
        ? e.code
        : "GOOGLE_SIGNIN_FAILED";
      res.redirect(`/?google_error=${code}`);
    }
  });
  app.post("/api/auth/google/session", limiter, (req, res) => {
    res.set("Cache-Control", "no-store");
    const handoff = cookie(req, "drishatnt _oauth_handoff");
    const row = db
      .prepare("SELECT * FROM oauth_handoffs WHERE id=?")
      .get(digest(handoff));
    if (!row || row.expires < Date.now())
      fail(
        "GOOGLE_HANDOFF_EXPIRED",
        "Google sign-in expired. Please sign in again.",
        401,
      );
    db.prepare("DELETE FROM oauth_handoffs WHERE id=?").run(digest(handoff));
    res.clearCookie("drishatnt _oauth_handoff", cookieOptions());
    res.json({ token: issueToken(row.user_id) });
  });
}
