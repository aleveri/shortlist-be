// Keep recently used links alive even when several reviewers create demos.
// The age predicate and deletes share one transaction to avoid racing a refresh.
export async function pruneDemos(db: D1Database, keep = 40) {
  const expired = `SELECT id FROM workspaces WHERE id <> 'main' AND (
    last_active < unixepoch() - 604800 OR (
      last_active < unixepoch() - 86400 AND id NOT IN (
        SELECT id FROM workspaces WHERE id <> 'main' ORDER BY last_active DESC, created DESC, id DESC LIMIT ?
      )
    )
  ) ORDER BY last_active, id LIMIT 40`;
  await db.batch([
    db.prepare(`DELETE FROM candidates WHERE substr(owner, 1, instr(owner, '/') - 1) IN (${expired})`).bind(keep),
    db.prepare(`DELETE FROM workspaces WHERE id IN (${expired})`).bind(keep),
  ]);
}

export async function pruneReceipts(db: D1Database) {
  // Bound each maintenance run and keep the whole retry window.
  return db.prepare(
    "DELETE FROM receipts WHERE rowid IN (SELECT rowid FROM receipts WHERE created_at < unixepoch() - 86400 ORDER BY created_at LIMIT 1000)",
  ).run();
}
