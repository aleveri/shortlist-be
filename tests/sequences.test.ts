import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./harness.ts";

test("receipt failure rolls back each command and the same key can safely retry", async t => {
  const h = await fixture(t);
  const path = "candidates/k1/";
  const revision = () => h.db.prepare("SELECT revision FROM candidates WHERE owner = 'main/k1'").first("revision");
  async function exercise(endpoint: string, body: object, tag?: string) {
    const key = crypto.randomUUID();
    const send = () => h.request(path + endpoint, body, { tag, key });
    const before = await h.profile("k1");
    const version = await revision();
    await h.db.prepare("CREATE TRIGGER fail_receipt BEFORE INSERT ON receipts BEGIN SELECT RAISE(ABORT, 'injected'); END").run();
    try {
      assert.equal((await send()).status, 503, endpoint);
      assert.deepEqual(await h.profile("k1"), before);
      assert.equal(await revision(), version);
    } finally {
      await h.db.prepare("DROP TRIGGER fail_receipt").run();
    }
    const result = await send();
    assert.equal(result.status, endpoint === "applications" ? 201 : 200);
    const committed = await revision();
    assert.notEqual(committed, version);
    assert.deepEqual(await send(), result);
    assert.equal(await revision(), committed);
    return result.data.applicationId;
  }
  await exercise("summary", { summary: "Updated" }, (await h.profile("k1")).summaryTag);
  const id = await exercise("applications", { openingId: "o1" });
  await exercise("applications/" + id + "/present", { summaryTag: (await h.profile("k1")).summaryTag });
  await exercise("applications/" + id + "/withdraw", { expectedStatus: "presented" });
});

for (const seed of [71, 1234, 9551]) {
  test("generated application history matches an independent model, seed " + seed, async t => {
    const h = await fixture(t);
    let state = seed;
    const pick = (n: number) => Math.floor(((state = state * 16807 % 2147483647) / 2147483647) * n);
    const clients = ["c1", "c1", "c2", "c3", "c2"];
    type Row = { id: string; opening: string; status: string; snapshot: string | null };
    const rows: Row[] = [];
    const held = () => rows.find(row => row.status === "presented")?.opening;
    const client = (opening?: string) => opening ? clients[Number(opening.slice(1)) - 1] : null;
    let profile = await h.profile("k1");
    let summary = profile.summary;
    for (let step = 0; step < 40; step++) {
      const context = "seed " + seed + ", step " + step;
      const opening = "o" + (1 + pick(5));
      const active = rows.find(row => row.opening === opening && row.status !== "withdrawn");
      const allowed = opening !== "o5" && (!held() || client(held()) === client(opening));
      const action = pick(8);
      if (action === 0) {
        summary = "Version " + step;
        assert.equal((await h.request("candidates/k1/summary", { summary }, { tag: profile.summaryTag })).status, 200, context);
      } else if (!active || action === 1) {
        const result = await h.add("k1", opening);
        assert.equal(result.status, allowed && !active ? 201 : 409, context);
        if (result.status === 201) rows.unshift({ id: result.data.applicationId, opening, status: "draft", snapshot: null });
      } else if (action < 4 || active.status === "presented") {
        assert.equal((await h.withdraw("k1", active.id, active.status)).status, 200, context);
        active.status = "withdrawn";
      } else {
        assert.equal((await h.present(profile, active.id)).status, allowed ? 200 : 409, context);
        if (allowed) {
          active.status = "presented";
          active.snapshot = summary;
        }
      }
      profile = await h.profile("k1");
      assert.equal(profile.summary, summary, context);
      assert.equal(profile.reservation?.clientId ?? null, client(held()), context);
      assert.deepEqual(profile.applications.map(({ id, opening, status, snapshot }) =>
        ({ id, opening, status, snapshot })), rows, context);
    }
  });
}
