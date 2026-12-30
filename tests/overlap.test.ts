import assert from "node:assert/strict";
import test from "node:test";
import { barrier, fixture } from "./harness.ts";

test("three clients submit four times each against the same revision", async (t) => {
  const h = await fixture(t);
  assert.equal((await h.add("k6", "o4")).status, 201);
  const peter = await h.profile("k6");
  assert.equal(peter.applications.length, 3);
  const requests = 12;
  const gate = barrier(requests);
  h.setBarrier(gate.wait);
  const replies = await Promise.all(
    Array.from({ length: requests }, (_, i) =>
      h.present(peter, peter.applications[i % 3].id, i % 2 ? "r1" : "r2"),
    ),
  );
  assert.equal(gate.arrivals(), requests);
  const winners = replies.filter((r) => r.status === 200);
  assert.equal(winners.length, 1);
  const final = await h.profile("k6");
  assert.deepEqual(final.reservation?.applicationIds, [winners[0].data.applicationId]);
  assert.equal(final.applications.filter((a) => a.status === "draft").length, 2);
  for (const [i, reply] of replies.entries()) {
    if (reply.status === 200) continue;
    assert.equal(reply.status, 409);
    const same = peter.applications[i % 3].id === winners[0].data.applicationId;
    assert.equal(reply.data.code, same ? "ALREADY_PRESENTED" : "RESERVED_FOR_CLIENT");
  }
});

test("clearing a summary while presenting preserves the exact version sent", async (t) => {
  const h = await fixture(t);
  const ivan = await h.profile("k4");
  const gate = barrier();
  h.setBarrier(gate.wait);
  const [clear, send] = await Promise.all([
    h.request("candidates/k4/summary", { summary: "" }, { tag: ivan.summaryTag }),
    h.present(ivan, ivan.applications[0].id, "r2"),
  ]);
  assert.equal(gate.arrivals(), 2);
  assert.equal(clear.status, 200);
  const after = await h.profile("k4");
  assert.equal(after.summary, "");
  const app = after.applications[0];
  if (send.status === 200) {
    assert.equal(app.status, "presented");
    assert.equal(app.snapshot, ivan.summary);
    assert.deepEqual(after.reservation?.applicationIds, [app.id]);
  } else {
    assert.equal(send.status, 409);
    assert.equal(send.data.code, "SUMMARY_CHANGED");
    assert.equal(app.status, "draft");
    assert.equal(app.snapshot, null);
    assert.equal(after.reservation, null);
  }
});

test("a draft for another client can only be created before the reservation commits", async (t) => {
  const h = await fixture(t);
  const ivan = await h.profile("k4");
  const gate = barrier();
  h.setBarrier(gate.wait);
  const [send, add] = await Promise.all([
    h.present(ivan, ivan.applications[0].id),
    h.request("candidates/k4/applications", { openingId: "o1" }, { actor: "r2" }),
  ]);
  assert.equal(gate.arrivals(), 2);
  assert.equal(send.status, 200);
  const after = await h.profile("k4");
  assert.equal(after.reservation?.clientId, "c2");
  const other = after.openings.find((j) => j.id === "o1")!;
  assert.equal(other.canAdd, false);
  assert.equal(other.canPresent, false);
  if (add.status === 201) {
    assert.equal(other.active?.status, "draft");
    assert.equal(other.active?.id, add.data.applicationId);
    assert.equal((await h.present(after, add.data.applicationId)).status, 409);
  } else {
    assert.equal(add.status, 409);
    assert.equal(add.data.code, "RESERVED_FOR_CLIENT");
    assert.equal(other.active, null);
  }
});
