import assert from "node:assert/strict";
import test from "node:test";
import { barrier, fixture } from "./harness.ts";

test("Case 8 | Peter Vale can be presented to exactly one of two different clients", async (t) => {
  const h = await fixture(t);
  const peter = await h.profile("k6");
  const dental = peter.applications.find((a) => a.opening === "o1")!;
  const roofing = peter.applications.find((a) => a.opening === "o3")!;
  const gate = barrier();
  h.setBarrier(gate.wait);
  const results = await Promise.all([
    h.present(peter, dental.id, "r1"),
    h.present(peter, roofing.id, "r2"),
  ]);
  assert.equal(gate.arrivals(), 2, "both HTTP requests reached the write boundary");
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const winner = results.find((r) => r.status === 200)!;
  const loser = results.find((r) => r.status === 409)!;
  assert.equal(loser.data.code, "RESERVED_FOR_CLIENT");
  const rows = await h.db
    .prepare("SELECT id, status, actor FROM applications WHERE owner='main/k6'")
    .all();
  assert.equal(rows.results.length, 2);
  const sent = rows.results.filter((row) => row.status === "presented");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].id, winner.data.applicationId);
  assert.equal(sent[0].actor, sent[0].id === dental.id ? "r1" : "r2");
  assert.equal(rows.results.filter((row) => row.status === "draft").length, 1);
  assert.equal(loser.data.reservation.clientId, sent[0].id === dental.id ? "c1" : "c2");
  assert.ok(loser.data.message.includes(loser.data.reservation.name));
  console.log("Overlapping requests:", gate.arrivals());
  console.log("Dana (Dental):", results[0].status, "| Omar (Roofing):", results[1].status);
  console.log(loser.data.message);
  console.log("Persisted: 1 presented, 1 draft.");
});
