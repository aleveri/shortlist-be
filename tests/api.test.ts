import test from "node:test";
import assert from "node:assert/strict";
import { barrier, fixture } from "./harness.ts";
import { seed } from "../server/store.ts";

test("assessment profile flows, each starting from the supplied fixture", async (t) => {
  const h = await fixture(t);
  await t.test("1. Search for Lucia and create one draft", async () => {
    const list = await h.request("candidates?q=%20LUCi%20");
    assert.deepEqual(
      list.data.candidates.map((p: { id: string }) => p.id),
      ["k1"],
    );
    assert.equal((await h.request("candidates?q=xyz")).data.candidates.length, 0);
    assert.equal((await h.add("k1", "o1")).status, 201);
    await seed(h.db, "main");
    const lucia = await h.profile("k1");
    assert.equal(lucia.applications.length, 1);
    assert.equal(lucia.applications[0].status, "draft");
    assert.equal(lucia.reservation, null);
  });
  await t.test("2. Only Tomas's current client is allowed", async () => {
    await h.reset();
    const tomas = await h.profile("k2");
    const blocked = await h.add("k2", "o3");
    assert.equal(blocked.status, 409);
    assert.deepEqual(blocked.data.reasons, tomas.openings[2].addBlockers);
    assert.match(blocked.data.message, /Example Dental.*Withdraw/);
    assert.equal((await h.add("k2", "o2")).status, 201);
  });
  await t.test("3. A withdrawal releases Tomas immediately", async () => {
    await h.reset();
    const tomas = await h.profile("k2");
    assert.equal((await h.withdraw("k2", tomas.applications[0].id, "presented")).status, 200);
    assert.equal((await h.add("k2", "o3")).status, 201);
  });
  await t.test("4. Naledi needs a substantive summary only at presentation", async () => {
    await h.reset();
    const added = await h.add("k3", "o4");
    assert.equal(added.status, 201);
    const person = await h.profile("k3");
    const id = added.data.applicationId;
    const result = await h.present(person, id);
    assert.equal(result.status, 422);
    assert.equal(result.data.code, "SUMMARY_REQUIRED");
    assert.equal(person.openings[3].presentBlockers[0].action, "edit");
    const edit = (summary: string, tag: string) =>
      h.request("candidates/k3/summary", { summary }, { tag });
    assert.equal((await edit("  \u200B\t", person.summaryTag)).status, 200);
    assert.equal((await h.present(await h.profile("k3"), id)).status, 422);
    const current = await h.profile("k3");
    assert.equal((await edit("Support engineer", current.summaryTag)).status, 200);
    assert.equal((await edit("Stale", current.summaryTag)).status, 412);
    assert.equal((await h.present(current, id)).data.code, "SUMMARY_CHANGED");
    const updated = await h.profile("k3");
    assert.equal(updated.applications[0].status, "draft");
    assert.equal((await h.present(updated, id)).status, 200);
    assert.equal((await edit("", updated.summaryTag)).status, 200);
    assert.equal((await h.profile("k3")).applications[0].snapshot, "Support engineer");
  });
  await t.test("5. Ivan sees his existing draft before adding", async () => {
    await h.reset();
    const job = (await h.profile("k4")).openings[2];
    assert.equal(job.active?.status, "draft");
    assert.equal(job.canAdd, false);
    assert.equal((await h.add("k4", "o3")).data.code, "ALREADY_DRAFT");
  });
  await t.test("6. Carla can reapply without overwriting history", async () => {
    await h.reset();
    const previous = (await h.profile("k5")).applications[0].id;
    const result = await h.add("k5", "o4");
    assert.equal(result.status, 201);
    assert.notEqual(result.data.applicationId, previous);
    assert.equal((await h.withdraw("k5", previous)).status, 409);
    assert.deepEqual(
      (await h.profile("k5")).applications.map((a) => a.status),
      ["draft", "withdrawn"],
    );
  });
  await t.test("7. Bookkeeper is visibly closed for everyone, even with a reservation", async () => {
    await h.reset();
    for (const person of (await h.request("candidates")).data.candidates) {
      const job = (await h.profile(person.id)).openings[4];
      assert.equal(job.addBlockers[0].code, "OPENING_CLOSED");
      assert.equal((await h.add(person.id, "o5")).data.code, "OPENING_CLOSED");
    }
  });
});

test("same-client presentations can both win. Only the final withdrawal releases", async (t) => {
  const h = await fixture(t);
  const ids = await Promise.all(["o1", "o2", "o3"].map((o) => h.add("k1", o)));
  assert.ok(ids.every((response) => response.status === 201));
  const person = await h.profile("k1");
  const gate = barrier();
  h.setBarrier(gate.wait);
  const [a, b, c] = ids.map((r) => r.data.applicationId);
  const sent = await Promise.all([h.present(person, a), h.present(person, b, "r2")]);
  h.setBarrier();
  assert.equal(gate.arrivals(), 2);
  assert.deepEqual(
    sent.map((r) => r.status),
    [200, 200],
  );
  assert.equal((await h.profile("k1")).reservation?.applicationIds.length, 2);
  assert.equal((await h.withdraw("k1", a, "presented")).status, 200);
  assert.equal((await h.present(person, c)).status, 409);
  assert.equal((await h.withdraw("k1", b, "presented")).status, 200);
  assert.equal((await h.present(person, c)).status, 200);
});

test("duplicate clicks, safe retries after withdrawal and atomic rollback", async (t) => {
  const h = await fixture(t);
  await h.reset();
  const key = crypto.randomUUID();
  const gate = barrier();
  h.setBarrier(gate.wait);
  const [a, b] = await Promise.all([h.add("k1", "o1", key), h.add("k1", "o1", key)]);
  h.setBarrier();
  assert.deepEqual(a, b);
  assert.equal(a.status, 201);
  assert.equal((await h.add("k1", "o2", key)).data.code, "KEY_REUSED");
  const id = a.data.applicationId;
  await assert.rejects(
    h.db.batch([
      h.db.prepare("UPDATE candidates SET summary = 'uncommitted' WHERE owner='main/k1'"),
      h.db.prepare(
        "INSERT INTO applications (id, owner, opening, status, changed) VALUES ('bad','main/k1','o1','draft','now')",
      ),
    ]),
    /UNIQUE/,
  );
  assert.notEqual((await h.profile("k1")).summary, "uncommitted");
  await h.withdraw("k1", id);
  assert.deepEqual(await h.add("k1", "o1", key), a);
  assert.equal((await h.profile("k1")).applications[0].status, "withdrawn");
  assert.equal((await h.add("k1", "o1")).status, 201);
});

test("simultaneous independent commands never overwrite each other", async (t) => {
  const h = await fixture(t);
  const race = async (
    left: () => Promise<{ status: number }>,
    right: () => Promise<{ status: number }>,
  ) => {
    const gate = barrier();
    h.setBarrier(gate.wait);
    const replies = await Promise.all([left(), right()]);
    h.setBarrier();
    assert.equal(gate.arrivals(), 2);
    return replies.map((r) => r.status).sort();
  };
  const draft = () => h.add("k1", "o1");
  assert.deepEqual(await race(draft, draft), [201, 409]);
  const lucia = await h.profile("k1");
  const id = lucia.applications[0].id;
  const send = () => h.present(lucia, id);
  assert.deepEqual(await race(send, () => h.withdraw("k1", id)), [200, 409]);
  const peter = await h.profile("k6");
  const present = () => h.present(peter, peter.applications[0].id);
  assert.deepEqual(await race(present, present), [200, 409]);
  await h.reset();
  const edit = (summary: string) =>
    h.request("candidates/k1/summary", { summary }, { tag: person.summaryTag });
  const person = await h.profile("k1");
  assert.deepEqual(
    await race(
      () => edit("First"),
      () => edit("Second"),
    ),
    [200, 412],
  );
});

test("closing a job prevents a stale write but cannot trap a reservation", async (t) => {
  const h = await fixture(t);
  const ivan = await h.profile("k4");
  const closeJob = (job: string) =>
    h.db
      .prepare("UPDATE workspace_openings SET status='closed' WHERE workspace='main' AND opening_id=?")
      .bind(job)
      .run();
  h.setBarrier(async () => {
    await closeJob("o3");
  });
  assert.equal((await h.present(ivan, ivan.applications[0].id)).data.code, "OPENING_CLOSED");
  h.setBarrier();
  assert.equal((await h.withdraw("k4", ivan.applications[0].id)).status, 200);
  await closeJob("o1");
  const tomas = await h.profile("k2");
  assert.ok(tomas.reservation);
  assert.equal((await h.withdraw("k2", tomas.applications[0].id, "presented")).status, 200);
  assert.equal((await h.profile("k2")).reservation, null);
});

test("invalid input, stale state, cross-profile IDs and isolated demos", async (t) => {
  const h = await fixture(t);
  const ivan = await h.profile("k4");
  const id = ivan.applications[0].id;
  assert.equal((await h.withdraw("k1", id)).status, 404);
  assert.equal(
    (await h.request("candidates/k1/applications", { openingId: "o1", status: "presented" })).status,
    400,
  );
  assert.equal(
    (await h.request("candidates/k1/applications", { openingId: "o1" }, { actor: "invalid" })).status,
    400,
  );
  assert.equal((await h.add("k1", "missing")).status, 404);
  assert.equal((await h.add("missing", "o1")).status, 404);
  assert.equal((await h.present(ivan, id)).status, 200);
  assert.equal((await h.withdraw("k4", id)).data.code, "STATE_CHANGED");
  const demo = (await h.request("demos", {})).data.id;
  assert.equal((await h.profile("k4", demo)).applications[0].status, "draft");
  assert.equal((await h.profile("k4")).applications[0].status, "presented");
  await h.reset();
  await h.reset();
  const count = await h.db
    .prepare("SELECT COUNT(*) AS n FROM applications WHERE owner LIKE 'main/%'")
    .first("n");
  assert.equal(count, 5);
});

test("closing a job in one demo does not close it in another workspace", async (t) => {
  const h = await fixture(t);
  const demo = (await h.request("demos", {})).data.id;
  await h.profile("k1", demo);
  await h.db
    .prepare("UPDATE workspace_openings SET status='closed' WHERE workspace=? AND opening_id='o1'")
    .bind(demo)
    .run();
  const isolated = await h.profile("k1", demo);
  const main = await h.profile("k1");
  assert.equal(isolated.openings.find((job) => job.id === "o1")?.status, "closed");
  assert.equal(main.openings.find((job) => job.id === "o1")?.status, "open");
  assert.equal((await h.add("k1", "o1")).status, 201);
});

test("punctuation alone is not a presentable summary", async (t) => {
  const h = await fixture(t);
  const draft = (await h.add("k3", "o4")).data.applicationId;
  const before = await h.profile("k3");
  assert.equal(
    (await h.request("candidates/k3/summary", { summary: "..." }, { tag: before.summaryTag })).status,
    200,
  );
  const after = await h.profile("k3");
  assert.equal(after.summary, "");
  assert.equal((await h.present(after, draft)).data.code, "SUMMARY_REQUIRED");
});
