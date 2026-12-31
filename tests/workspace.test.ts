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
  await h.profile("k1", first);
  await h.profile("k1", second);
  await h.db.prepare("UPDATE workspaces SET last_active = unixepoch() - 90000 WHERE id <> 'main'").run();
  await h.profile("k1", first);
  await pruneDemos(h.db, 1);
  const remaining = await h.db
    .prepare("SELECT id FROM workspaces WHERE id <> 'main' ORDER BY created ASC, id ASC")
    .all<{ id: string }>();
  assert.equal(remaining.results.length, 1);
  const kept = remaining.results[0].id;
  assert.equal(kept, first);
  const removed = kept === first ? second : first;
  assert.equal((await h.request("candidates/k1", undefined, { demo: kept })).status, 200);
  assert.equal((await h.request("candidates/k1", undefined, { demo: removed })).status, 404);
  assert.equal((await h.profile("k1")).applications.length, 0);
  const leftover = await h.db
    .prepare("SELECT COUNT(*) AS n FROM candidates WHERE owner LIKE ?")
    .bind(`${removed}/%`)
    .first("n");
  assert.equal(leftover, 0);
});

test("roster, titles and client names come from the database catalog", async (t) => {
  const h = await fixture(t);
  await h.profile("k1");
  await h.db.prepare("UPDATE clients SET name = 'Catalog Dental' WHERE id = 'c1'").run();
  await h.db.prepare("UPDATE openings SET title = 'Catalog Support' WHERE id = 'o1'").run();
  await h.db.prepare("UPDATE candidates SET name = 'Catalog Lucia' WHERE owner = 'main/k1'").run();
  const roster = await h.request("candidates?q=Catalog");
  assert.deepEqual(
    roster.data.candidates.map((person: { id: string }) => person.id),
    ["k1"],
  );
  const lucia = await h.profile("k1");
  assert.equal(lucia.name, "Catalog Lucia");
  assert.equal(lucia.openings[0].title, "Catalog Support");
  assert.equal(lucia.openings[0].client, "Catalog Dental");
});

test("an inconsistent reservation blocks every client until a withdrawal repairs it", async t => {
  const h = await fixture(t);
  const peter = await h.profile("k6");
  await h.db.prepare("UPDATE applications SET status='presented', snapshot='Existing' WHERE owner='main/k6'").run();
  const broken = await h.profile("k6");
  assert.ok(broken.openings.every(job => !job.canAdd && !job.canPresent));
  assert.equal((await h.add("k6", "o2")).status, 409);
  const roofing = peter.applications.find(app => app.opening === "o3")!;
  assert.equal((await h.withdraw("k6", roofing.id, "presented")).status, 200);
  assert.equal((await h.add("k6", "o2")).status, 201);
});

test("a summary retry returns the original version after another edit", async t => {
  const h = await fixture(t);
  const tag = (await h.profile("k1")).summaryTag;
  const key = crypto.randomUUID();
  const save = () => h.request<{summaryTag: string}>("candidates/k1/summary", { summary: "A" }, { key, tag });
  const first = await save();
  assert.equal(first.data.summaryTag, (await h.profile("k1")).summaryTag);
  await h.request("candidates/k1/summary", { summary: "B" }, { tag: first.data.summaryTag, actor: "r2" });
  assert.deepEqual(await save(), first);
  assert.equal((await h.profile("k1")).summary, "B");
});

test("paging withdrawn history keeps reservations and old withdrawal conflicts intact", async t => {
  const h = await fixture(t);
  await h.profile("k2");
  await h.db.batch(Array.from({ length: 22 }, (_, i) =>
    h.db.prepare("INSERT INTO applications (id,owner,opening,status,changed) VALUES (?, 'main/k2','o2','withdrawn','sample')").bind("old-" + i)));
  const page = async (n: number) => (await h.request<import("../contracts/api.ts").Profile>("candidates/k2?historyPage=" + n)).data;
  const first = await page(1);
  const second = await page(2);
  assert.equal(first.applications.length, 21);
  assert.equal(second.applications.length, 3);
  assert.deepEqual(second.history, { page: 2, pages: 2, total: 23 });
  assert.equal(second.reservation?.clientId, "c1");
  assert.equal((await h.withdraw("k2", "old-0")).data.code, "APPLICATION_WITHDRAWN");
  assert.equal((await h.request("candidates/k2?historyPage=-1")).status, 400);
});
