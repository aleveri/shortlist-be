import localWorker from "../scripts/local-worker.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./harness.ts";
import { handle } from "../server/http.ts";
import { pruneReceipts } from "../server/store.ts";

test("legacy cleanup cannot mutate the stored summary during a profile read", async t => {
  const h = await fixture(t);
  const before = await h.profile("k1");
  await h.db.prepare("UPDATE candidates SET summary = '  Legacy  ' WHERE owner = 'main/k1'").run();
  assert.equal((await h.profile("k1")).summary, "Legacy");
  const row = await h.db.prepare("SELECT summary, summary_tag FROM candidates WHERE owner = 'main/k1'").first();
  assert.equal(row?.summary, "  Legacy  ");
  assert.equal(row?.summary_tag, before.summaryTag);
});

test("cleanup keeps recent receipts and replay results", async t => {
  const h = await fixture(t);
  const key = crypto.randomUUID();
  const first = await h.add("k1", "o1", key);
  await h.add("k1", "o2");
  await h.db.prepare("UPDATE receipts SET created_at = unixepoch() - 90000 WHERE token <> ?").bind(key).run();
  assert.equal((await pruneReceipts(h.db)).meta.changes, 1);
  assert.deepEqual(await h.add("k1", "o1", key), first);
});

test("local reset restores the default sample without a second process", async t => {
  const h = await fixture(t);
  const tag = (await h.profile("k1")).summaryTag;
  assert.equal((await h.request("candidates/k1/summary", { summary: "Changed" }, { tag })).status, 200);
  assert.equal((await h.add("k1", "o1")).status, 201);
  const request = new Request(h.base + "reset", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  assert.equal((await fetch(request.clone())).status, 404);
  const browser = request.clone();
  browser.headers.set("Origin", new URL(h.base).origin);
  const env = { DB: h.db };
  assert.equal((await localWorker.fetch(browser, env)).status, 403);
  assert.equal((await localWorker.fetch(new Request("https://example.org/api/reset", request.clone()), env)).status, 403);
  assert.equal((await h.profile("k1")).summary, "Changed");
  const reset = await localWorker.fetch(request, env);
  assert.equal(reset.status, 200);
  assert.deepEqual(await reset.json(), { restored: true });
  const lucia = await h.profile("k1");
  assert.equal(lucia.summary, "Six years in phone and chat support.");
  assert.equal(lucia.applications.length, 0);
  assert.equal((await h.profile("k2")).applications[0].status, "presented");
});

test("route and method precede media, key and byte validation", async t => {
  const { db } = await fixture(t);
  const send = (method: string, path: string, type = "application/json", body = "{}", length?: string) =>
    handle(new Request("http://localhost/api/" + path, { method, body,
      headers: { "content-type": type, ...(length ? { "content-length": length } : {}) },
    }), db);
  for (const type of ["Application/JSON", "application/json ; charset=utf-8"]) {
    assert.equal((await send("POST", "demos", type)).status, 201);
  }
  const res = await send("DELETE", "candidates/k1/summary");
  assert.equal(res.status, 405);
  assert.equal(res.headers.get("Allow"), "PUT");
  assert.equal((await send("POST", "candidates/k1/summary/a/present")).status, 404);
  assert.equal((await send("POST", "candidates/k1/applications", "text/plain")).status, 415);
  assert.equal((await send("POST", "demos", undefined, "x".repeat(32001))).status, 413);
  assert.equal((await send("POST", "demos", undefined, "\u00e9".repeat(16001))).status, 413);
  assert.equal((await send("POST", "demos", undefined, "{}", "32001")).status, 413);
});
