import { sample } from "../domain/sample.ts";
import {
  normalizeSummary,
  type Application,
  type Candidate,
  type Opening,
  type Status,
} from "../domain/policy.ts";

export type Snapshot = {
  revision: string;
  candidate: Candidate;
  openings: Opening[];
  receipt?: { intent: string; result: string };
};

export type Change =
  | { action: "add"; opening: string; id: string }
  | { action: "present"; opening: string; id: string; summary: string }
  | { action: "withdraw"; id: string }
  | { action: "summary"; summary: string };

export type Operation = { owner: string; actor: string; token: string; intent: string };

const DEMO_LIMIT = 40;

export const ownerOf = (workspace: string, person: string) => `${workspace}/${person}`;

export function workspaceOf(owner: string) {
  const slash = owner.indexOf("/");
  return slash === -1 ? owner : owner.slice(0, slash);
}

function asStatus(value: unknown): Status {
  if (value === "draft" || value === "presented" || value === "withdrawn") return value;
  throw new Error("Stored application status is invalid.");
}

function asApplication(row: Record<string, unknown>): Application {
  return {
    id: String(row.id),
    opening: String(row.opening),
    status: asStatus(row.status),
    actor: row.actor == null ? null : String(row.actor),
    changed: String(row.changed),
    snapshot: row.snapshot == null ? null : String(row.snapshot),
  };
}

async function deleteWorkspace(db: D1Database, workspace: string) {
  if (workspace === "main") return;
  await db.batch([
    db.prepare("DELETE FROM candidates WHERE owner LIKE ?").bind(`${workspace}/%`),
    db.prepare("DELETE FROM workspace_openings WHERE workspace = ?").bind(workspace),
    db.prepare("DELETE FROM workspaces WHERE id = ?").bind(workspace),
  ]);
}

export async function pruneDemos(db: D1Database, keep = DEMO_LIMIT) {
  const rows = await db
    .prepare("SELECT id FROM workspaces WHERE id <> 'main' ORDER BY created ASC, id ASC")
    .all<{ id: string }>();
  const extra = rows.results.length - keep;
  if (extra <= 0) return;
  for (const row of rows.results.slice(0, extra)) await deleteWorkspace(db, row.id);
}

// Seed in a single batch. A concurrent initializer cannot re-create withdrawn
// fixture rows because only the initializer that inserted the owner can seed it.
export async function seed(db: D1Database, workspace: string, reset = false) {
  const query = (sql: string, ...params: string[]) => db.prepare(sql).bind(...params);
  const statements: D1PreparedStatement[] = [];
  const created = new Date().toISOString();

  statements.push(query("INSERT OR IGNORE INTO workspaces (id, created) VALUES (?, ?)", workspace, created));

  for (const job of sample.openings) {
    statements.push(query("INSERT OR IGNORE INTO openings (id, status) VALUES (?, ?)", job.id, job.status));
    statements.push(
      query(
        "INSERT OR IGNORE INTO workspace_openings (workspace, opening_id, status) VALUES (?, ?, ?)",
        workspace,
        job.id,
        job.status,
      ),
    );
    if (reset) {
      statements.push(
        query(
          "UPDATE workspace_openings SET status = ? WHERE workspace = ? AND opening_id = ?",
          job.status,
          workspace,
          job.id,
        ),
      );
    }
  }

  for (const person of sample.candidates) {
    const owner = ownerOf(workspace, person.id);
    const seedId = crypto.randomUUID();
    if (reset) statements.push(query("DELETE FROM candidates WHERE owner = ?", owner));
    statements.push(
      query(
        `INSERT OR IGNORE INTO candidates (owner, summary, summary_tag, revision)
         VALUES (?, ?, ?, ?)`,
        owner,
        person.summary,
        seedId,
        seedId,
      ),
    );
    for (const application of sample.applications.filter((item) => item.candidateId === person.id)) {
      statements.push(
        query(
          `INSERT INTO applications (id, owner, opening, status, changed, snapshot)
           SELECT ?, owner, ?, ?, 'sample', CASE WHEN ? = 'presented' THEN summary END
           FROM candidates WHERE owner = ? AND revision = ?`,
          crypto.randomUUID(),
          application.openingId,
          application.status,
          application.status,
          owner,
          seedId,
        ),
      );
    }
  }

  await db.batch(statements);
}

export async function load(
  db: D1Database,
  workspace: string,
  id: string,
  actor = "",
  token = "",
): Promise<Snapshot | null> {
  const person = sample.candidates.find((candidate) => candidate.id === id);
  if (!person) return null;
  const owner = ownerOf(workspace, id);

  // D1 batches give all parts of a profile the same transactional snapshot.
  const [people, rows, jobs, receipts] = await db.batch<Record<string, unknown>>([
    db.prepare("SELECT summary, summary_tag, revision FROM candidates WHERE owner = ?").bind(owner),
    db
      .prepare(
        `SELECT id, opening, status, snapshot, actor, changed
         FROM applications WHERE owner = ? ORDER BY rowid DESC`,
      )
      .bind(owner),
    db.prepare("SELECT opening_id AS id, status FROM workspace_openings WHERE workspace = ?").bind(workspace),
    db
      .prepare("SELECT intent, result FROM receipts WHERE owner = ? AND actor = ? AND token = ?")
      .bind(owner, actor, token),
  ]);

  const personRow = people.results[0];
  if (!personRow) return null;

  const storedSummary = String(personRow.summary);
  const summary = normalizeSummary(storedSummary);
  if (summary !== storedSummary) {
    await db.prepare("UPDATE candidates SET summary = ? WHERE owner = ?").bind(summary, owner).run();
  }

  const openings: Opening[] = sample.openings.map((opening) => ({
    ...opening,
    status: jobs.results.find((row) => row.id === opening.id)?.status === "open" ? "open" : "closed",
  }));

  return {
    revision: String(personRow.revision),
    openings,
    candidate: {
      ...person,
      summary,
      summaryTag: String(personRow.summary_tag),
      applications: rows.results.map(asApplication),
    },
    receipt: receipts.results[0]
      ? {
          intent: String(receipts.results[0].intent),
          result: String(receipts.results[0].result),
        }
      : undefined,
  };
}

// A fresh nonce makes all trailing statements conditional on winning the first
// write. A stale writer changes zero rows and must evaluate the policy again.
export async function commit(
  db: D1Database,
  operation: Operation,
  expectedRevision: string,
  change: Change,
  result: string,
) {
  const { owner, actor, token, intent } = operation;
  const workspace = workspaceOf(owner);
  const revision = crypto.randomUUID();
  const now = new Date().toISOString();
  const openingId = "opening" in change ? change.opening : null;
  const summary = change.action === "summary" ? change.summary : null;

  const batch = [
    db
      .prepare(
        `UPDATE candidates SET revision = ?,
           summary_tag = CASE WHEN ? IS NULL THEN summary_tag ELSE ? END,
           summary = COALESCE(?, summary)
         WHERE owner = ? AND revision = ?
           AND (? IS NULL OR EXISTS (
             SELECT 1 FROM workspace_openings
             WHERE workspace = ? AND opening_id = ? AND status = 'open'
           ))`,
      )
      .bind(
        revision,
        summary,
        revision,
        summary,
        owner,
        expectedRevision,
        openingId,
        workspace,
        openingId,
      ),
  ];

  if (change.action === "add") {
    batch.push(
      db
        .prepare(
          `INSERT INTO applications (id, owner, opening, status, actor, changed)
           SELECT ?, owner, ?, 'draft', ?, ? FROM candidates WHERE owner = ? AND revision = ?`,
        )
        .bind(change.id, change.opening, actor, now, owner, revision),
    );
  } else if (change.action !== "summary") {
    batch.push(
      db
        .prepare(
          `UPDATE applications SET status = ?, actor = ?, changed = ?,
             snapshot = COALESCE(?, snapshot)
           WHERE id = ? AND owner = ?
             AND EXISTS (SELECT 1 FROM candidates WHERE owner = ? AND revision = ?)`,
        )
        .bind(
          change.action === "present" ? "presented" : "withdrawn",
          actor,
          now,
          change.action === "present" ? change.summary : null,
          change.id,
          owner,
          owner,
          revision,
        ),
    );
  }

  batch.push(
    db
      .prepare(
        `INSERT INTO receipts (owner, actor, token, intent, result)
         SELECT owner, ?, ?, ?, ? FROM candidates WHERE owner = ? AND revision = ?`,
      )
      .bind(actor, token, intent, result, owner, revision),
  );

  const [outcome] = await db.batch(batch);
  return outcome.meta.changes === 1;
}
