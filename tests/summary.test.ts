import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./harness.ts";

test("invisible summaries stay empty and cannot be presented through HTTP", async (t) => {
  const h = await fixture(t);
  const draft = (await h.add("k3", "o4")).data.applicationId;
  const invisible = [
    "\u0000", "\u0007", "\uFE0F", "\u2800", "\u3164", "\u034F",
    "\u115F\u1160", "\u200B\uFEFF\u200D", "\u0301", "\t\n\r", "\uD800",
  ];
  for (const summary of invisible) {
    const before = await h.profile("k3");
    const label = "U+" + summary.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0");
    const save = await h.request("candidates/k3/summary", { summary }, { tag: before.summaryTag });
    assert.equal(save.status, 200, label);
    const after = await h.profile("k3");
    const send = await h.present(after, draft);
    assert.equal(send.status, 422, label);
    assert.equal(send.data.code, "SUMMARY_REQUIRED", label);
    assert.equal(after.summary, "", label);
    assert.equal(after.openings.find((j) => j.id === "o4")?.canPresent, false, label);
  }
  const current = await h.profile("k3");
  assert.equal(current.applications[0].status, "draft");
  assert.equal(current.reservation, null);
});

test("visible Unicode, line breaks and joined emoji survive cleanup and presentation", async (t) => {
  const h = await fixture(t);
  const draft = (await h.add("k3", "o4")).data.applicationId;
  const before = await h.profile("k3");
  const summary = "\0Resume\u0301\0review\n日本語\tहिन्दी 🧑‍💻";
  const expected = "Resume\u0301 review\n日本語\tहिन्दी 🧑‍💻";
  const save = await h.request("candidates/k3/summary", { summary }, { tag: before.summaryTag });
  assert.equal(save.status, 200);
  const updated = await h.profile("k3");
  assert.equal(updated.summary, expected);
  assert.equal((await h.present(updated, draft)).status, 200);
  assert.equal((await h.profile("k3")).applications[0].snapshot, expected);
});

test("a legacy NUL prefix cannot produce a storage error at presentation", async (t) => {
  const h = await fixture(t);
  const draft = (await h.add("k3", "o4")).data.applicationId;
  await h.db.prepare("UPDATE candidates SET summary = ? WHERE owner = 'main/k3'")
    .bind("\0Existing summary").run();
  const person = await h.profile("k3");
  assert.equal((await h.present(person, draft)).status, 200);
  assert.equal((await h.profile("k3")).applications[0].snapshot, "Existing summary");
});

test("4,000 UTF-16 units round-trip and an oversized edit keeps the previous version", async (t) => {
  const h = await fixture(t);
  const original = await h.profile("k3");
  const summary = "🌎".repeat(2000);
  const edit = (value: string, tag: string) =>
    h.request("candidates/k3/summary", { summary: value }, { tag });
  assert.equal((await edit(summary, original.summaryTag)).status, 200);
  const before = await h.profile("k3");
  assert.equal(before.summary, summary);
  assert.equal((await edit(summary + "x", before.summaryTag)).status, 400);
  const after = await h.profile("k3");
  assert.equal(after.summary, summary);
  assert.equal(after.summaryTag, before.summaryTag);
});

test("each profile starts with a distinct summary version", async (t) => {
  const h = await fixture(t);
  const lucia = await h.profile("k1");
  const tomas = await h.profile("k2");
  const edit = await h.request(
    "candidates/k2/summary",
    { summary: "Wrong record" },
    { tag: lucia.summaryTag },
  );
  assert.equal(edit.status, 412);
  assert.equal((await h.profile("k2")).summary, tomas.summary);
});
