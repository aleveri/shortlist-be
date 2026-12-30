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
