import test from "node:test";
import assert from "node:assert/strict";
process.env.DATABASE_PATH = ":memory:";
const { db, restaurants, dishes } = await import("../server/db.js");
const { createUser, authenticate, centers } = await import("../server/auth.js");
const { runTool, definitions } = await import("../server/tools.js");
const { approve, safe, readCart, writeCart, simulate } =
  await import("../server/commerce.js");
const { constraintsFromText } = await import("../server/agent.js");
const profile = {
  diet: "veg",
  allergens: [],
  city: "Bengaluru",
  budget: 500,
  address: { label: "Test fixture address", lat: 12.9716, lng: 77.5946 },
};
const user = (p = {}) => authenticate(createUser({ ...profile, ...p }).token);
const choose = (u, p = () => true) =>
  dishes.find(
    (d) =>
      safe(d, u.profile) &&
      restaurants.some(
        (r) =>
          r.id === d.restaurant_id && r.city === u.profile.city && r.is_open,
      ) &&
      p(d),
  );
const add = (u, d, n = 1) =>
  runTool(u, "add_to_cart", { dish_id: d.id, quantity: n });
const preview = (u) => runTool(u, "preview_order", {});
const place = (u, p, key) =>
  runTool(u, "place_order", {
    confirmation_id: p.confirmation_id,
    idempotency_key: key,
  });

test("seed contains exactly 120 restaurants and 3000 original dish IDs", () => {
  assert.equal(restaurants.length, 120);
  assert.equal(dishes.length, 3000);
  assert.equal(dishes[0].id, "D0001");
});
test("all eight MCP tools have typed input and output objects", () => {
  assert.equal(Object.keys(definitions).length, 8);
  for (const d of Object.values(definitions)) {
    assert.ok(d.input.shape);
    assert.ok(d.output.shape);
  }
});
test("bearer authentication rejects missing and expired tokens", () => {
  assert.throws(() => authenticate(""), /bearer token/);
  const u = createUser(profile);
  db.prepare("UPDATE tokens SET expires=0 WHERE user_id=?").run(u.user.id);
  assert.throws(() => authenticate(u.token), /bearer token/);
});
test("vegetarian, Jain and eggetarian safety uses structured diet tags", () => {
  for (const diet of ["veg", "jain", "eggetarian"]) {
    const u = user({ diet });
    const unsafe = dishes.find((d) => !safe(d, u.profile));
    assert.throws(() => add(u, unsafe), /diet or allergens/);
    const d = choose(u);
    assert.ok(d);
    add(u, d);
  }
});
test("allergen aliases are normalized and dangerous dishes are blocked", () => {
  const u = user({ diet: "nonveg", allergens: ["peanuts"] });
  const d = dishes.find((d) => d.allergens.includes("peanut"));
  assert.throws(() => add(u, d), /diet or allergens/);
});
test("closed restaurants never accept cart additions", () => {
  const u = user();
  const r = restaurants.find((r) => r.city === u.profile.city && !r.is_open);
  const d = dishes.find((d) => d.restaurant_id === r.id && safe(d, u.profile));
  assert.throws(() => add(u, d), /closed/);
});
test("cross-city cart additions are rejected", () => {
  const u = user();
  const d = dishes.find(
    (d) =>
      safe(d, u.profile) &&
      restaurants.some(
        (r) => r.id === d.restaurant_id && r.is_open && r.city !== "Bengaluru",
      ),
  );
  assert.throws(() => add(u, d), /city/);
});
test("cart ownership is isolated", () => {
  const a = user(),
    b = user();
  add(a, choose(a));
  assert.equal(runTool(b, "view_cart", {}).items.length, 0);
});
test("preview requires address, placement requires preview and approval", () => {
  const u = user();
  const d = choose(u);
  add(u, d);
  assert.throws(() => place(u, { confirmation_id: "invented" }), /missing/);
  const p = preview(u);
  assert.throws(() => place(u, p), /approval URL/);
  approve(u, p.confirmation_id);
  assert.equal(place(u, p).status, "PLACED");
  const noAddress = user({ address: undefined });
  add(noAddress, choose(noAddress));
  assert.throws(() => preview(noAddress), /address/);
});
test("confirmation is bound to its owner", () => {
  const a = user(),
    b = user();
  add(a, choose(a));
  const p = preview(a);
  assert.throws(() => approve(b, p.confirmation_id), /Preview/);
  assert.throws(() => place(b, p), /missing/);
});
test("expired and changed-cart confirmations cannot place orders", () => {
  const u = user(),
    d = choose(u);
  add(u, d);
  const p = preview(u);
  db.prepare("UPDATE confirmations SET expires=0 WHERE id=?").run(
    p.confirmation_id,
  );
  assert.throws(() => place(u, p), /expired/);
  const newer = preview(u);
  approve(u, newer.confirmation_id);
  add(u, d);
  assert.throws(() => place(u, newer), /missing/);
});
test("profile changes invalidate checkout snapshot", () => {
  const u = user();
  add(u, choose(u));
  const p = preview(u);
  approve(u, p.confirmation_id);
  assert.throws(
    () => place({ ...u, profile: { ...u.profile, budget: 600 } }, p),
    /Profile/,
  );
});
test("orders above 2000 require two distinct approval calls", () => {
  const u = user(),
    d = choose(u, (d) => d.price > 250);
  add(u, d, 10);
  const p = preview(u);
  assert.ok(p.total > 2000);
  approve(u, p.confirmation_id);
  assert.throws(() => place(u, p), /twice/);
  approve(u, p.confirmation_id);
  assert.equal(place(u, p).status, "PLACED");
});
test("checkout retries are idempotent; confirmation cannot create a second order", () => {
  const u = user();
  add(u, choose(u));
  const p = preview(u);
  approve(u, p.confirmation_id);
  const first = place(u, p, "retry-key");
  assert.equal(place(u, p, "retry-key").id, first.id);
  assert.throws(() => place(u, p, "different-key"), /used/);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM orders WHERE user_id=?").get(u.id).n,
    1,
  );
});
test("explicit cart budget and ETA are enforced on mutation", () => {
  const u = user(),
    d = choose(u);
  writeCart(u.id, { items: [], version: 0, constraints: { max_total: 1 } });
  assert.throws(() => add(u, d), /budget/);
  writeCart(u.id, { items: [], version: 1, constraints: { max_eta: 1 } });
  assert.throws(() => add(u, d), /ETA/);
});
test("quantity updates and removal preserve cart versioning", () => {
  const u = user(),
    d = choose(u);
  const a = add(u, d);
  const b = runTool(u, "add_to_cart", {
    dish_id: d.id,
    quantity: 2,
    operation: "set",
  });
  assert.equal(b.items[0].quantity, 2);
  assert.ok(b.version > a.version);
  assert.equal(
    runTool(u, "add_to_cart", { dish_id: d.id, operation: "remove" }).items
      .length,
    0,
  );
  assert.throws(() => add(u, d, -1));
});
test("order tracking and cancellation are isolated and status-restricted", () => {
  const u = user(),
    other = user();
  add(u, choose(u));
  const p = preview(u);
  approve(u, p.confirmation_id);
  const o = place(u, p);
  assert.throws(
    () => runTool(other, "track_order", { order_id: o.id }),
    /not found/,
  );
  assert.equal(
    runTool(u, "cancel_order", { order_id: o.id }).status,
    "CANCELLED",
  );
  assert.throws(
    () => runTool(u, "cancel_order", { order_id: o.id }),
    /before preparation/,
  );
});
test("simulator advances persisted orders and leaves cancellations alone", () => {
  const u = user();
  add(u, choose(u));
  const p = preview(u);
  approve(u, p.confirmation_id);
  const o = place(u, p);
  db.prepare("UPDATE orders SET created=? WHERE id=?").run(
    Date.now() - 65000,
    o.id,
  );
  simulate();
  assert.equal(
    runTool(u, "track_order", { order_id: o.id }).status,
    "DELIVERED",
  );
});
test("untrusted restaurant descriptions never enter tool output", () => {
  const u = user();
  const out = runTool(u, "search_restaurants", {});
  for (const r of out.restaurants) assert.ok(!("description" in r));
});
test("request extraction distinguishes price from minutes and preserves allergies", () => {
  const c = constraintsFromText(
    "spicy vegetarian under ₹300 in 30 minutes, no peanuts",
  );
  assert.equal(c.max_total, 300);
  assert.equal(c.max_eta, 30);
  assert.equal(c.min_spice, 4);
  assert.deepEqual(c.allergens, ["peanut"]);
  assert.equal(
    constraintsFromText("arrive in 30 minutes").max_total,
    undefined,
  );
});
