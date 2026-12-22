import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
const port = Number(process.env.TEST_PORT) || 4321,
  base = `http://127.0.0.1:${port}`;
let child, token, client, other, preview, order;
const logs = [];
async function api(path, method = "GET", body, t = token) {
  const r = await fetch(base + path, {
    method,
    headers: {
      ...(t ? { Authorization: `Bearer ${t}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: r.status, data: await r.json() };
}
async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  return {
    error: result.isError,
    data: result.structuredContent || JSON.parse(result.content[0].text),
  };
}
async function chat(text, t = token) {
  const r = await fetch(base + "/api/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${t}`,
    },
    body: JSON.stringify({ message: text, mode: "offline" }),
  });
  assert.equal(r.status, 200);
  const events = (await r.text())
    .split("\n")
    .filter((l) => l.startsWith("data: "))
    .map((l) => JSON.parse(l.slice(6)));
  return {
    events,
    reply: events.find((e) => e.type === "reply")?.text,
    preview: events.find((e) => e.type === "preview")?.preview,
    order: events.find((e) => e.type === "order")?.order,
  };
}
before(async () => {
  child = spawn(process.execPath, ["server/index.js"], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      PUBLIC_URL: "",
      DATABASE_PATH: ":memory:",
      LLM_API_KEY: "",
      ENABLE_EVAL: "true",
      SIMULATOR_STEP_MS: "150",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (b) => logs.push(b.toString()));
  child.stderr.on("data", (b) => logs.push(b.toString()));
  let ready = false;
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(base + "/api/health");
      if (r.ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(ready, logs.join(""));
  token = (
    await api(
      "/api/eval/token",
      "POST",
      { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 },
      null,
    )
  ).data.token;
  other = (
    await api(
      "/api/eval/token",
      "POST",
      { diet: "veg", allergens: [], city: "Bengaluru", budget: 500 },
      null,
    )
  ).data.token;
  client = new Client({
    name: "drishatnt -integration-tests",
    version: "1.0.0",
  });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
});
after(async () => {
  await client?.close();
  child?.kill();
});
test("HTTP health reports seeded data and offline mode", async () => {
  const r = await api("/api/health");
  assert.equal(r.data.restaurants, 120);
  assert.equal(r.data.dishes, 3000);
  assert.equal(r.data.agent_mode, "offline");
});
test("built scripts and styles load with the browser origin on a custom port", async () => {
  const origin = "http://localhost:" + port;
  const html = await (await fetch(base + "/")).text();
  const assets = [
    ...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(js|css))"/g),
  ];
  assert.deepEqual(new Set(assets.map((m) => m[2])), new Set(["js", "css"]));
  for (const [, path, type] of assets) {
    const response = await fetch(base + path, { headers: { Origin: origin } });
    assert.equal(response.status, 200, path);
    assert.match(
      response.headers.get("content-type"),
      type === "js" ? /^(text|application)\/javascript\b/ : /^text\/css\b/,
    );
    assert.ok((await response.text()).length);
  }
  const wrongPort = port === 4317 ? 4318 : 4317;
  const denied = await fetch(base + "/api/health", {
    headers: { Origin: "http://localhost:" + wrongPort },
  });
  assert.equal(denied.status, 403);
});
test("REST rejects anonymous access and foreign origins", async () => {
  assert.equal((await api("/api/cart", "GET", null, null)).status, 401);
  const r = await fetch(base + "/api/cart", {
    headers: {
      Authorization: `Bearer ${token}`,
      Origin: "https://untrusted.example",
    },
  });
  assert.equal(r.status, 403);
});
test("MCP initialization and tools/list expose eight schemas over Streamable HTTP", async () => {
  const { tools } = await client.listTools();
  assert.equal(tools.length, 8);
  for (const tool of tools) {
    assert.ok(tool.inputSchema);
    assert.ok(tool.outputSchema);
  }
});
test("actual MCP client searches, reads menu, adds and previews", async () => {
  const r = await call("search_restaurants", {
    max_price: 300,
    min_spice: 4,
    max_eta: 30,
  });
  assert.ok(r.data.restaurants.length);
  const restaurant = r.data.restaurants[0];
  const d = restaurant.eligible_dishes[0];
  assert.ok(d.eta_minutes <= 30);
  const menu = await call("get_menu", { restaurant_id: restaurant.id });
  assert.ok(
    menu.data.dishes.every(
      (d) => d.veg_type === "veg" && !d.allergens.includes("peanut"),
    ),
  );
  const c = await call("add_to_cart", { dish_id: d.id });
  assert.equal(c.data.items.length, 1);
  preview = (await call("preview_order")).data;
  assert.ok(preview.confirmation_id);
  assert.equal(
    new URL(preview.approval_url).origin,
    `http://localhost:${port}`,
  );
});
test("MCP cannot place without a valid approved confirmation", async () => {
  assert.ok((await call("place_order", { confirmation_id: "fake" })).error);
  assert.ok(
    (await call("place_order", { confirmation_id: preview.confirmation_id }))
      .error,
  );
  const otherPreview = await api(
    `/api/confirmations/${preview.confirmation_id}/approve`,
    "POST",
    {},
    other,
  );
  assert.equal(otherPreview.status, 400);
});
test("hosted approval then MCP placement creates exactly one owned order", async () => {
  assert.equal(
    (
      await api(
        `/api/confirmations/${preview.confirmation_id}/approve`,
        "POST",
        {},
      )
    ).status,
    200,
  );
  order = (
    await call("place_order", {
      confirmation_id: preview.confirmation_id,
      idempotency_key: "mcp-retry",
    })
  ).data;
  assert.equal(order.status, "PLACED");
  const again = await call("place_order", {
    confirmation_id: preview.confirmation_id,
    idempotency_key: "mcp-retry",
  });
  assert.equal(again.data.id, order.id);
  assert.equal((await api("/api/orders")).data.orders.length, 1);
  assert.equal(
    (await api("/api/orders", "GET", null, other)).data.orders.length,
    0,
  );
});
test("chat ambiguity is clarified without placing an order", async () => {
  const r = await chat("make it two", other);
  assert.match(r.reply, /Which dish/);
  assert.equal(
    (await api("/api/orders", "GET", null, other)).data.orders.length,
    0,
  );
});
test("named Bhel Puri with no peanuts asks before substituting", async () => {
  const fresh = (
    await api(
      "/api/eval/token",
      "POST",
      { diet: "veg", allergens: [], city: "Bengaluru", budget: 500 },
      null,
    )
  ).data.token;
  const first = await chat(
    "I want Bhel Puri from Urban Junction 109, but no peanuts.",
    fresh,
  );
  assert.match(first.reply, /Bhel Puri/i);
  assert.match(first.reply, /peanut/i);
  assert.match(first.reply, /haven.t added a substitute/i);
  assert.match(first.reply, /Would you like.*alternative\?/i);
  assert.equal(first.preview, undefined);
  assert.equal(
    (await api("/api/cart", "GET", null, fresh)).data.items.length,
    0,
  );
  assert.equal(
    (await api("/api/orders", "GET", null, fresh)).data.orders.length,
    0,
  );
  await chat("no", fresh);
  const declined = await chat("yes", fresh);
  assert.equal(declined.preview, undefined);
  assert.equal(
    (await api("/api/cart", "GET", null, fresh)).data.items.length,
    0,
  );
  await chat(
    "I want Bhel Puri from Urban Junction 109, but no peanuts.",
    fresh,
  );
  const accepted = await chat("yes", fresh);
  assert.ok(accepted.preview, accepted.reply);
  assert.ok(
    accepted.preview.items.every((d) => !d.allergens.includes("peanut")),
  );
  assert.equal(accepted.preview.restaurant.name, "Urban Junction 109");
  assert.equal(
    (await api("/api/orders", "GET", null, fresh)).data.orders.length,
    0,
  );
});
test("chat builds preview, edits quantity and requires a separate yes", async () => {
  const r = await chat("something spicy under 500", other);
  assert.ok(r.preview);
  assert.equal(
    (await api("/api/orders", "GET", null, other)).data.orders.length,
    0,
  );
  const edit = await chat("make it two", other);
  assert.ok(edit.preview);
  assert.equal(edit.preview.items[0].quantity, 2);
  const old = await api(
    "/api/tools/place_order",
    "POST",
    { confirmation_id: r.preview.confirmation_id },
    other,
  );
  assert.equal(old.status, 400);
  const placed = await chat("yes", other);
  assert.ok(placed.order);
});
test("chat swaps to a less spicy dish and invalidates the previous preview", async () => {
  const fresh = (
    await api(
      "/api/eval/token",
      "POST",
      { diet: "veg", allergens: [], city: "Bengaluru", budget: 1000 },
      null,
    )
  ).data.token;
  const first = await chat("something spicy under 500", fresh);
  assert.ok(first.preview);
  const second = await chat("swap it for something less spicy", fresh);
  assert.ok(second.preview, second.reply);
  assert.ok(second.preview.items.every((d) => d.spice_level <= 2));
  assert.notEqual(first.preview.items[0].id, second.preview.items[0].id);
});
test("signup, login, profile update and logout work", async () => {
  const email = `test-${Date.now()}@example.test`;
  const a = await api(
    "/api/auth/signup",
    "POST",
    { email, password: "test-only-password" },
    null,
  );
  assert.equal(a.status, 201);
  const wrong = await api(
    "/api/auth/login",
    "POST",
    { email, password: "wrong-password" },
    null,
  );
  assert.equal(wrong.status, 401);
  const b = await api(
    "/api/auth/login",
    "POST",
    { email, password: "test-only-password" },
    null,
  );
  assert.equal(b.status, 200);
  const changed = await api(
    "/api/profile",
    "PUT",
    { diet: "jain", allergens: ["dairy"], city: "Pune", budget: 700 },
    b.data.token,
  );
  assert.equal(changed.status, 200);
  await api("/api/auth/logout", "POST", {}, b.data.token);
  assert.equal((await api("/api/me", "GET", null, b.data.token)).status, 401);
});
test("order SSE is authenticated and streams owned events", async () => {
  const abort = new AbortController();
  const r = await fetch(base + "/api/orders/events", {
    headers: { Authorization: `Bearer ${token}` },
    signal: abort.signal,
  });
  assert.equal(
    r.headers.get("content-type").split(";")[0],
    "text/event-stream",
  );
  const reader = r.body.getReader();
  const value = await reader.read();
  const event = JSON.parse(
    new TextDecoder().decode(value.value).split("data: ")[1].trim(),
  );
  assert.equal(event.type, "orders");
  assert.equal(event.orders[0].id, order.id);
  abort.abort();
});
test("simulator reaches delivered and rejects cancellation after preparation", async () => {
  await new Promise((r) => setTimeout(r, 1100));
  const o = await call("track_order", { order_id: order.id });
  assert.equal(o.data.status, "DELIVERED");
  assert.ok((await call("cancel_order", { order_id: order.id })).error);
});
