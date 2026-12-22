import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
const path = process.env.DATABASE_PATH || "runtime/drishatnt .sqlite";
if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
export const db = new DatabaseSync(path);
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE,password TEXT,profile TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tokens(token TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS restaurants(id TEXT PRIMARY KEY,data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS dishes(id TEXT PRIMARY KEY,restaurant_id TEXT NOT NULL REFERENCES restaurants(id),data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS carts(user_id TEXT PRIMARY KEY REFERENCES users(id),version INTEGER NOT NULL DEFAULT 0,data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS confirmations(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),version INTEGER NOT NULL,expires INTEGER NOT NULL,data TEXT NOT NULL,approved INTEGER DEFAULT 0,used INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),status TEXT NOT NULL,created INTEGER NOT NULL,data TEXT NOT NULL,idempotency TEXT NOT NULL,UNIQUE(user_id,idempotency));
CREATE TABLE IF NOT EXISTS chats(user_id TEXT PRIMARY KEY REFERENCES users(id),data TEXT NOT NULL);
`);
if (!db.prepare("SELECT id FROM restaurants LIMIT 1").get()) {
  db.exec("BEGIN");
  for (const r of JSON.parse(readFileSync("data/restaurants.json", "utf8")))
    db.prepare("INSERT INTO restaurants VALUES(?,?)").run(
      r.id,
      JSON.stringify(r),
    );
  for (const d of JSON.parse(readFileSync("data/dishes.json", "utf8")))
    db.prepare("INSERT INTO dishes VALUES(?,?,?)").run(
      d.id,
      d.restaurant_id,
      JSON.stringify(d),
    );
  db.exec("COMMIT");
}
export const restaurants = db
  .prepare("SELECT data FROM restaurants")
  .all()
  .map((r) => JSON.parse(r.data));
export const dishes = db
  .prepare("SELECT data FROM dishes")
  .all()
  .map((r) => JSON.parse(r.data));
export function transaction(fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
