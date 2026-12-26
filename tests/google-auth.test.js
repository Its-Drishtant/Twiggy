import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
process.env.DATABASE_PATH = ":memory:";
const { validateGoogleIdToken, userForGoogle, googleEnabled } =
  await import("../server/google-auth.js");
const { createUser } = await import("../server/auth.js");
const { db } = await import("../server/db.js");
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const jwk = {
  ...publicKey.export({ format: "jwk" }),
  kid: "fixture-key",
  alg: "RS256",
  use: "sig",
};
const claims = {
  iss: "https://accounts.google.com",
  aud: "fixture-client",
  sub: "google-user-123",
  email: "google@example.test",
  email_verified: true,
  nonce: "fixture-nonce",
  iat: Math.floor(Date.now() / 1000),
  exp: Math.floor(Date.now() / 1000) + 300,
};
function signed(c = claims, h = { alg: "RS256", kid: "fixture-key" }) {
  const input = [h, c]
    .map((v) => Buffer.from(JSON.stringify(v)).toString("base64url"))
    .join(".");
  return (
    input +
    "." +
    sign("RSA-SHA256", Buffer.from(input), privateKey).toString("base64url")
  );
}
const validate = (t) =>
  validateGoogleIdToken(t, "fixture-nonce", "fixture-client", [jwk]);
test("Google remains disabled without both manually supplied credentials", () => {
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
  assert.equal(googleEnabled(), false);
});
test("OIDC accepts a correctly signed token with all required claims", () => {
  assert.equal(validate(signed()).sub, claims.sub);
});
test("OIDC rejects invalid issuer, audience, nonce, expiry and unverified email", () => {
  for (const change of [
    { iss: "https://example.test" },
    { aud: "different-client" },
    { nonce: "different" },
    { exp: 0 },
    { email_verified: false },
    { azp: "different-client" },
    { iat: Math.floor(Date.now() / 1000) + 600 },
  ])
    assert.throws(
      () => validate(signed({ ...claims, ...change })),
      /verification failed/,
    );
});
test("OIDC requires an approved signing algorithm and a known Google key", () => {
  assert.throws(
    () => validate(signed(claims, { alg: "none", kid: "fixture-key" })),
    /verification failed/,
  );
  assert.throws(
    () => validate(signed(claims, { alg: "RS256", kid: "unknown-key" })),
    /verification failed/,
  );
});
test("Google identity maps to one stable user and does not link by email", () => {
  const id = userForGoogle(claims);
  assert.equal(userForGoogle(claims), id);
  assert.equal(
    db.prepare("SELECT password FROM users WHERE id=?").get(id).password,
    null,
  );
  createUser({}, "existing@example.test", "test-only-password");
  assert.throws(
    () =>
      userForGoogle({
        ...claims,
        sub: "different-sub",
        email: "existing@example.test",
      }),
    /automatic account linking is disabled/,
  );
  assert.throws(
    () => userForGoogle({ ...claims, sub: "another-sub" }),
    /automatic account linking is disabled/,
  );
});
