import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./harness.ts";
import { pruneDemos } from "../server/store.ts";

test("old demo workspaces are pruned and leave the default sample untouched", async (t) => {
  const h = await fixture(t);
  const first = (await h.request("demos", {})).data.id;
  const second = (await h.request("demos", {})).data.id;
  await h.profile("k1", first);
  await h.profile("k1", second);
  await pruneDemos(h.db, 1);
  const remaining = await h.db
    .prepare("SELECT id FROM workspaces WHERE id <> 'main' ORDER BY created ASC, id ASC")
    .all<{ id: string }>();
  assert.equal(remaining.results.length, 1);
  const kept = remaining.results[0].id;
  const removed = kept === first ? second : first;
  assert.equal((await h.request("candidates/k1", undefined, { demo: kept })).status, 200);
  assert.equal((await h.request("candidates/k1", undefined, { demo: removed })).status, 404);
  assert.equal((await h.profile("k1")).applications.length, 0);
});
