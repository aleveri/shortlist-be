import { sample } from "../domain/sample.ts";
import { ensureCatalog, ownerOf, seedStatements } from "../server/store.ts";

export async function restore(db: D1Database) {
  await ensureCatalog(db);
  await db.batch([
    ...sample.candidates.map(person =>
      db.prepare("DELETE FROM candidates WHERE owner = ?").bind(ownerOf("main", person.id))),
    ...sample.openings.map(job =>
      db.prepare("DELETE FROM workspace_openings WHERE workspace = 'main' AND opening_id = ?").bind(job.id)),
    ...seedStatements(db, "main"),
  ]);
}
