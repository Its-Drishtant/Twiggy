import { port, publicOrigin } from "./origin.js";
import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { db, restaurants, dishes } from "./db.js";
import {
  auth,
  createUser,
  login,
  profileSchema,
  fail,
  digest,
  centers,
} from "./auth.js";
import { makeMcp, runTool } from "./tools.js";
import {
  cartView,
  readCart,
  writeCart,
  approve,
  orderView,
  simulate,
} from "./commerce.js";
import { chat, readState } from "./agent.js";
import { mountGoogleAuth } from "./google-auth.js";

const app = express();
app.disable("x-powered-by");
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        connectSrc: ["'self'", "ws://localhost:*", "ws://127.0.0.1:*"],
        imgSrc: ["'self'", "data:"],
        upgradeInsecureRequests: null,
      },
    },
    crossOriginEmbedderPolicy: false,
  }),
);
app.use(express.json({ limit: "64kb" }));
const allowedOrigins = new Set([publicOrigin, `http://127.0.0.1:${port}`]);
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && !allowedOrigins.has(origin)) {
    return res
      .status(403)
      .json({
        error: { code: "ORIGIN_DENIED", message: "Origin is not allowed" },
      });
  }
  next();
});
const authLimit = rateLimit({
  windowMs: 60000,
  limit: 60,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});
mountGoogleAuth(app, authLimit);
app.get("/api/health", (req, res) =>
  res.json({
    ok: true,
    restaurants: restaurants.length,
    dishes: dishes.length,
    agent_mode: process.env.LLM_API_KEY ? "llm" : "offline",
    model: process.env.LLM_API_KEY
      ? process.env.LLM_MODEL || "gemini-3.8-flash"
      : null,
  }),
);
const credentials = z.object({
  email: z
    .string()
    .email()
    .transform((s) => s.toLowerCase()),
  password: z.string().min(10).max(128),
});
app.post("/api/auth/signup", authLimit, (req, res) => {
  const c = credentials.parse(req.body);
  if (db.prepare("SELECT id FROM users WHERE email=?").get(c.email))
    fail("EMAIL_EXISTS", "An account with that email already exists", 409);
  res.status(201).json(createUser(req.body.profile || {}, c.email, c.password));
});
app.post("/api/auth/login", authLimit, (req, res) => {
  const c = credentials.parse(req.body);
  res.json(login(c.email, c.password));
});
app.post("/api/eval/token", authLimit, (req, res) => {
  if (process.env.ENABLE_EVAL === "false")
    fail("DISABLED", "Evaluation token endpoint is disabled", 404);
  const p = profileSchema.parse(req.body);
  if (!p.address) {
    const [lat, lng] = centers[p.city];
    p.address = {
      label: `Evaluation fixture: ${p.city} city centre`,
      lat,
      lng,
    };
  }
  res.status(201).json({ token: createUser(p).token });
});
app.post("/api/auth/logout", auth, (req, res) => {
  db.prepare("DELETE FROM tokens WHERE token=?").run(digest(req.token));
  res.json({ ok: true });
});
app.get("/api/me", auth, (req, res) => res.json(req.user));
app.put("/api/profile", auth, (req, res) => {
  const profile = profileSchema.parse(req.body);
  db.prepare("UPDATE users SET profile=? WHERE id=?").run(
    JSON.stringify(profile),
    req.user.id,
  );
  writeCart(req.user.id, readCart(req.user.id));
  res.json(profile);
});
app.get("/api/restaurants", auth, (req, res) =>
  res.json(
    runTool(req.user, "search_restaurants", {
      query: req.query.q || undefined,
      cuisine: req.query.cuisine || undefined,
      limit: 120,
    }),
  ),
);
app.get("/api/restaurants/:id/menu", auth, (req, res) =>
  res.json(runTool(req.user, "get_menu", { restaurant_id: req.params.id })),
);
app.get("/api/cart", auth, (req, res) => res.json(cartView(req.user)));
app.delete("/api/cart", auth, (req, res) =>
  res.json(
    cartView(
      req.user,
      writeCart(req.user.id, {
        items: [],
        constraints: {},
        version: readCart(req.user.id).version,
      }),
    ),
  ),
);
app.post("/api/tools/:name", auth, (req, res) =>
  res.json(runTool(req.user, req.params.name, req.body)),
);
app.get("/api/orders", auth, (req, res) =>
  res.json({
    orders: db
      .prepare("SELECT * FROM orders WHERE user_id=? ORDER BY created DESC")
      .all(req.user.id)
      .map(orderView),
  }),
);
app.get("/api/confirmations/:id", auth, (req, res) => {
  const c = db
    .prepare("SELECT * FROM confirmations WHERE id=? AND user_id=?")
    .get(req.params.id, req.user.id);
  if (
    !c ||
    c.used ||
    c.expires < Date.now() ||
    c.version !== readCart(req.user.id).version
  )
    fail("INVALID_CONFIRMATION", "Confirmation expired or changed", 404);
  res.json({
    ...JSON.parse(c.data),
    confirmation_id: c.id,
    expires_at: c.expires,
    approved: c.approved,
    required: JSON.parse(c.data).total > 2000 ? 2 : 1,
  });
});
app.post("/api/confirmations/:id/approve", auth, (req, res) =>
  res.json(approve(req.user, req.params.id)),
);
app.all("/mcp", auth, async (req, res, next) => {
  if (req.method !== "POST") {
    res.set("Allow", "POST");
    return res.status(405).json({ error: "Stateless MCP uses POST" });
  }
  const server = makeMcp(req.user);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on("close", () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    next(e);
  }
});
function sse(res) {
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  return (e) => res.write(`data: ${JSON.stringify(e)}\n\n`);
}
app.get("/api/orders/events", auth, (req, res) => {
  const send = sse(res);
  const push = () =>
    send({
      type: "orders",
      orders: db
        .prepare(
          "SELECT * FROM orders WHERE user_id=? ORDER BY created DESC LIMIT 20",
        )
        .all(req.user.id)
        .map(orderView),
    });
  push();
  const interval = setInterval(push, 2000);
  res.on("close", () => clearInterval(interval));
});
app.get("/api/chat", auth, (req, res) =>
  res.json({ history: readState(req.user.id).history }),
);
const busy = new Set();
app.post(
  "/api/chat",
  auth,
  rateLimit({
    windowMs: 60000,
    limit: 40,
    keyGenerator: (req) => req.user.id,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  }),
  async (req, res, next) => {
    try {
      const input = z
        .object({
          message: z.string().trim().min(1).max(3000),
          mode: z.enum(["offline", "llm"]).optional(),
        })
        .parse(req.body);
      if (busy.has(req.user.id))
        fail("TURN_IN_PROGRESS", "Wait for the current reply to finish", 409);
      busy.add(req.user.id);
      const send = sse(res);
      try {
        await chat(req.user, req.token, input.message, send, input.mode);
      } finally {
        busy.delete(req.user.id);
        res.end();
      }
    } catch (e) {
      next(e);
    }
  },
);
app.use("/api", (req, res) =>
  res
    .status(404)
    .json({ error: { code: "NOT_FOUND", message: "Endpoint not found" } }),
);
if (!process.argv.includes("--dev") && existsSync("dist/index.html")) {
  app.use(express.static("dist"));
  app.get("/{*path}", (req, res) => res.sendFile(resolve("dist/index.html")));
} else {
  const { createServer } = await import("vite");
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: "spa",
  });
  app.use(vite.middlewares);
}
app.use((e, req, res, next) => {
  if (res.headersSent) return next(e);
  const validation = e instanceof z.ZodError;
  res
    .status(validation ? 400 : e.status || 500)
    .json({
      error: {
        code: validation ? "VALIDATION_ERROR" : e.code || "INTERNAL_ERROR",
        message: validation
          ? e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
          : e.status
            ? e.message
            : "Unexpected server error",
      },
    });
  if (!validation && !e.status) console.error(e.message);
});
const timer = setInterval(simulate, 1000);
timer.unref();
const server = app.listen(port, process.env.HOST || "127.0.0.1", () =>
  console.log(
    `drishatnt  Genie: http://localhost:${port} · ${process.env.LLM_API_KEY ? "LLM" : "offline"} mode`,
  ),
);
process.on("SIGTERM", () => server.close(() => process.exit(0)));
