import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.ts";
import { openDatabase } from "../scripts/storage.ts";
import type { Profile, Roster } from "../contracts/api.ts";

const origin = "https://recruiter.example";
const base = "https://api.example/api/candidates";

test("cross-origin preflight allows only the declared frontend methods and headers", async (t) => {
  const db = await openDatabase();
  t.after(() => db.close());
  const env = { DB: db.db, FRONTEND_ORIGINS: "https://other.example, " + origin };
  const preflight = (method: string, names: string, from = origin) =>
    worker.fetch(new Request(base + "/k3/summary", {
      method: "OPTIONS",
      headers: {
        Origin: from,
        "Access-Control-Request-Method": method,
        "Access-Control-Request-Headers": names,
      },
    }), env);
  const ok = await preflight("PUT", "Content-Type, Idempotency-Key, If-Match");
  assert.equal(ok.status, 204);
  assert.equal((await preflight("GET", "If-None-Match")).status, 204);
  assert.equal(ok.headers.get("Access-Control-Allow-Origin"), origin);
  assert.match(ok.headers.get("Access-Control-Allow-Headers")!, /if-match/);
  assert.equal((await preflight("DELETE", "")).status, 403);
  assert.equal((await preflight("POST", "X-Other")).status, 403);
  assert.equal((await preflight("POST", "", "null")).status, 403);
});

test("cross-origin writes, errors, and requests without Origin work through the Worker", async (t) => {
  const db = await openDatabase();
  t.after(() => db.close());
  const env = { DB: db.db, FRONTEND_ORIGINS: origin };
  const roster = await worker.fetch(new Request(base), env);
  const data = await roster.json() as Roster;
  assert.equal(data.candidates.length, 6);
  assert.equal(data.recruiters.length, 2);
  const add = (from: string) => worker.fetch(new Request(base + "/k1/applications", {
    method: "POST",
    headers: {
      Origin: from,
      "Content-Type": "application/json",
      "Idempotency-Key": crypto.randomUUID(),
    },
    body: JSON.stringify({ recruiterId: data.recruiters[0].id, openingId: "o1" }),
  }), env);
  const denied = await add(origin + ".invalid");
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get("Access-Control-Allow-Origin"), null);
  const created = await add(origin);
  assert.equal(created.status, 201);
  assert.equal(created.headers.get("Access-Control-Allow-Origin"), origin);
  const conflict = await add(origin);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.headers.get("Access-Control-Allow-Origin"), origin);
  const read = await worker.fetch(new Request(base + "/k1", {
    headers: { Origin: "https://api.example" },
  }), env);
  const profile = await read.json() as Profile;
  assert.equal(profile.applications.length, 1);
  assert.equal(profile.applications[0].status, "draft");
  const reset = await worker.fetch(new Request("https://api.example/api/reset", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  }), env);
  assert.equal(reset.status, 404);
});

test("profile validators cover the catalog and history page across origins", async t => {
  const storage = await openDatabase();
  t.after(() => storage.close());
  const env = { DB: storage.db, FRONTEND_ORIGINS: origin };
  const get = (tag = "", page = 1) => worker.fetch(new Request(base + "/k1?historyPage=" + page, {
    headers: { Origin: origin, "If-None-Match": tag },
  }), env);
  const first = await get();
  assert.equal(first.status, 200);
  const tag = first.headers.get("ETag")!;
  assert.match(tag, /^"[a-f0-9]{64}"$/);
  const hit = await get('"old", W/' + tag);
  assert.equal(hit.status, 304);
  assert.equal(hit.headers.get("ETag"), tag);
  assert.equal(hit.headers.get("Access-Control-Expose-Headers"), "ETag");
  assert.equal(await hit.text(), "");
  assert.equal((await get(tag, 2)).status, 200);
  await storage.db.prepare("UPDATE workspace_openings SET status = 'closed' WHERE opening_id = 'o1'").run();
  const changed = await get(tag);
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.get("ETag"), tag);
});
