import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../scripts/storage.ts";
import { load, seed } from "../server/store.ts";
import { execute } from "../server/commands.ts";

test("a disk-backed database survives a full shutdown and repeated initialization", async () => {
  const dir = await mkdtemp(join(tmpdir(), "shortlist-"));
  let storage = await openDatabase(dir);
  try {
    await Promise.all([seed(storage.db, "main"), seed(storage.db, "main")]);
    const person = await load(storage.db, "main", "k2");
    assert.equal(person?.candidate.applications.length, 1);
    await execute(storage.db, "main", "k2", "r1", crypto.randomUUID(), {
      action: "summary",
      summary: "Updated before restart",
      match: person!.candidate.summaryTag,
    });
    await execute(storage.db, "main", "k2", "r1", crypto.randomUUID(), {
      action: "withdraw",
      id: person!.candidate.applications[0].id,
      expectedStatus: "presented",
    });
    await execute(storage.db, "main", "k2", "r2", crypto.randomUUID(), {
      action: "add",
      openingId: "o3",
    });
    await storage.close();
    storage = await openDatabase(dir);
    await seed(storage.db, "main");
    const after = await load(storage.db, "main", "k2");
    assert.equal(after?.candidate.summary, "Updated before restart");
    assert.deepEqual(
      after?.candidate.applications.map((a) => a.status),
      ["draft", "withdrawn"],
    );
  } finally {
    await storage.close();
    await rm(dir, { recursive: true, force: true });
  }
});
