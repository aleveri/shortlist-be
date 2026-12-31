import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

test("upgrading populated workspaces preserves edits, history and retry receipts", () => {
  const db = new DatabaseSync(":memory:");
  const migrate = (name: string) => db.exec(readFileSync("drizzle/" + name + ".sql", "utf8"));
  try {
    migrate("0000_swift_wrecking_crew");
    migrate("0001_busy_unicorn");
    db.exec(`
      INSERT INTO openings VALUES ('o1', 'open');
      INSERT INTO candidates VALUES ('main/k1', 'User edit', 'tag', 'revision');
      INSERT INTO applications (id,owner,opening,status,changed,snapshot)
        VALUES ('a','main/k1','o1','presented','sample','Sent summary');
      INSERT INTO receipts VALUES ('main/k1','r1','key','intent','result');
    `);
    migrate("0002_cool_siren");
    migrate("0003_bent_stardust");
    migrate("0004_wealthy_kree");
    migrate("0005_many_mesmero");
    assert.equal(db.prepare("SELECT count(*) AS n FROM workspaces WHERE last_active = 0").get()?.n, 0);
    assert.deepEqual({ ...db.prepare("SELECT name,summary,summary_tag,revision FROM candidates").get() },
      { name: "Lucia Ferro", summary: "User edit", summary_tag: "tag", revision: "revision" });
    assert.equal(db.prepare("SELECT snapshot FROM applications").get()?.snapshot, "Sent summary");
    assert.equal(db.prepare("SELECT client_id FROM openings").get()?.client_id, "c1");
    assert.equal(db.prepare("SELECT title FROM openings").get()?.title, "Customer Support Agent");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('openings') WHERE name = 'status'").get()?.n, 0);
    assert.equal(db.prepare("SELECT result FROM receipts WHERE created_at >= unixepoch()-60").get()?.result, "result");
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    db.close();
  }
});
