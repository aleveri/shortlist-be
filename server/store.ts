import { historyPageSize } from "../contracts/api.ts";
import { sample } from "../domain/sample.ts";
import {
  normalizeSummary,
  type Application,
  type Candidate,
  type Client,
  type Opening,
  type Status,
} from "../domain/policy.ts";
import type { Recruiter, Roster } from "../contracts/api.ts";

export type Snapshot = {
  revision: string;
  candidate: Candidate;
  openings: Opening[];
  clients: Client[];
  withdrawnCount: number;
  receipt?: { intent: string; result: string };
};

export type Change =
  | { action: "add"; opening: string; id: string }
  | { action: "present"; opening: string; id: string; summary: string }
  | { action: "withdraw"; id: string }
  | { action: "summary"; summary: string };

export type Operation = { owner: string; actor: string; token: string; intent: string };

export { pruneDemos, pruneReceipts } from "./maintenance.ts";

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

function asOpening(row: Record<string, unknown>): Opening {
  return {
    id: String(row.id),
    clientId: String(row.client_id),
    title: String(row.title),
    status: row.status === "open" ? "open" : "closed",
  };
}

async function seedCatalog(db: D1Database) {
  const query = (sql: string, ...params: string[]) => db.prepare(sql).bind(...params);
  const statements: D1PreparedStatement[] = [];
  for (const client of sample.clients) {
    statements.push(query("INSERT OR IGNORE INTO clients (id, name) VALUES (?, ?)", client.id, client.name));
  }
  for (const recruiter of sample.recruiters) {
    statements.push(
      query("INSERT OR IGNORE INTO recruiters (id, name) VALUES (?, ?)", recruiter.id, recruiter.name),
    );
  }
  for (const job of sample.openings) {
    statements.push(
      query(
        "INSERT OR IGNORE INTO openings (id, client_id, title) VALUES (?, ?, ?)",
        job.id,
        job.clientId,
        job.title,
      ),
    );
    statements.push(
      query(
        "UPDATE openings SET client_id = ?, title = ? WHERE id = ? AND (client_id = '' OR title = '')",
        job.clientId,
        job.title,
        job.id,
      ),
    );
  }
  await db.batch(statements);
}

export async function ensureCatalog(db: D1Database) {
  // A migration may already have populated clients before the first opening exists.
  const ready = await db.prepare(
    "SELECT 1 WHERE EXISTS (SELECT 1 FROM clients) AND EXISTS (SELECT 1 FROM recruiters) AND EXISTS (SELECT 1 FROM openings)",
  ).first();
  const staleOpening = await db
    .prepare("SELECT 1 FROM openings WHERE client_id = '' OR title = '' LIMIT 1")
    .first();
  const stalePerson = await db
    .prepare("SELECT 1 FROM candidates WHERE person_id = '' OR name = '' LIMIT 1")
    .first();
  if (ready && !staleOpening && !stalePerson) return;
  await seedCatalog(db);
  const statements = sample.candidates.map((person) =>
    db
      .prepare(
        `UPDATE candidates SET person_id = ?, name = ?, role = ?
         WHERE (person_id = '' OR name = '') AND (owner = ? OR owner LIKE ?)`,
      )
      .bind(person.id, person.name, person.role, person.id, `%/${person.id}`),
  );
  await db.batch(statements);
}

// Seed in a single batch. A concurrent initializer cannot re-create withdrawn
// fixture rows because only the initializer that inserted the owner can seed it.
export async function seed(db: D1Database, workspace: string, reset = false) {
  await ensureCatalog(db);
  const query = (sql: string, ...params: string[]) => db.prepare(sql).bind(...params);
  const statements: D1PreparedStatement[] = [];
  const created = new Date().toISOString();

  statements.push(query("INSERT OR IGNORE INTO workspaces (id, created, last_active) VALUES (?, ?, unixepoch())", workspace, created));

  for (const job of sample.openings) {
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
        `INSERT OR IGNORE INTO candidates (owner, person_id, name, role, summary, summary_tag, revision)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        owner,
        person.id,
        person.name,
        person.role,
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

export async function loadRoster(db: D1Database, query = ""): Promise<Roster> {
  await ensureCatalog(db);
  const initialized = await db.prepare("SELECT 1 FROM candidates WHERE owner LIKE 'main/%' AND person_id <> '' LIMIT 1").first();
  if (!initialized) await seed(db, "main");
  const needle = query.trim().toLowerCase();
  const [people, recruiters] = await db.batch<Record<string, unknown>>([
    db.prepare(
      `SELECT person_id AS id, name, role FROM candidates
       WHERE owner LIKE 'main/%' ORDER BY person_id`,
    ),
    db.prepare("SELECT id, name FROM recruiters ORDER BY id"),
  ]);
  const candidates = people.results
    .map((row) => ({ id: String(row.id), name: String(row.name), role: String(row.role) }))
    .filter(
      (candidate) =>
        !needle ||
        [candidate.name, candidate.role].some((value) => value.toLowerCase().includes(needle)),
    );
  return {
    candidates,
    recruiters: recruiters.results.map((row) => ({ id: String(row.id), name: String(row.name) })),
  };
}

export async function hasRecruiter(db: D1Database, id: string) {
  return Boolean(await db.prepare("SELECT 1 FROM recruiters WHERE id = ?").bind(id).first());
}

export async function load(
  db: D1Database,
  workspace: string,
  id: string,
  actor = "",
  token = "",
  historyPage?: number,
  targetId?: string,
): Promise<Snapshot | null> {
  const owner = ownerOf(workspace, id);
  await ensureCatalog(db);

  // D1 batches give all parts of a profile the same transactional snapshot.
  // Active rows always participate in policy decisions. A command also needs
  // its target so a repeated withdrawal can still return an actionable conflict.
  const history = targetId !== undefined
    ? db.prepare("SELECT * FROM applications WHERE owner = ? AND (status <> 'withdrawn' OR id = ?)").bind(owner, targetId)
    : historyPage
      ? db.prepare(`SELECT * FROM applications WHERE owner = ? AND (status <> 'withdrawn' OR rowid IN (
          SELECT rowid FROM applications WHERE owner = ? AND status = 'withdrawn'
          ORDER BY rowid DESC LIMIT ? OFFSET ?
        )) ORDER BY rowid DESC`).bind(owner, owner, historyPageSize, (historyPage - 1) * historyPageSize)
      : db.prepare("SELECT * FROM applications WHERE owner = ? ORDER BY rowid DESC").bind(owner);
  const statements = [
    db
      .prepare("SELECT person_id, name, role, summary, summary_tag, revision FROM candidates WHERE owner = ?")
      .bind(owner),
    history,
    db
      .prepare(
        `SELECT openings.id, openings.client_id, openings.title, workspace_openings.status
         FROM workspace_openings
         JOIN openings ON openings.id = workspace_openings.opening_id
         WHERE workspace_openings.workspace = ?
         ORDER BY openings.id`,
      )
      .bind(workspace),
    db.prepare("SELECT id, name FROM clients ORDER BY id"),
    db
      .prepare("SELECT intent, result FROM receipts WHERE owner = ? AND actor = ? AND token = ?")
      .bind(owner, actor, token),
  ];
  if (historyPage) {
    statements.push(db.prepare("SELECT COUNT(*) AS n FROM applications WHERE owner = ? AND status = 'withdrawn'").bind(owner));
  }
  if (workspace !== "main") {
    statements.push(db.prepare(
      "UPDATE workspaces SET last_active = unixepoch() WHERE id = ? AND last_active < unixepoch() - 60",
    ).bind(workspace));
  }
  const [people, rows, jobs, clients, receipts, withdrawn] = await db.batch<Record<string, unknown>>(statements);

  const personRow = people.results[0];
  if (!personRow) return null;

  // Legacy values are cleaned in memory. Only versioned commands may update a profile.
  const summary = normalizeSummary(String(personRow.summary));

  return {
    withdrawnCount: historyPage ? Number(withdrawn.results[0].n) : 0,
    revision: String(personRow.revision),
    openings: jobs.results.map(asOpening),
    clients: clients.results.map((row) => ({ id: String(row.id), name: String(row.name) })),
    candidate: {
      id: String(personRow.person_id || id),
      name: String(personRow.name),
      role: String(personRow.role),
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
  revision: string,
) {
  const { owner, actor, token, intent } = operation;
  const workspace = workspaceOf(owner);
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
        `INSERT INTO receipts (owner, actor, token, intent, result, created_at)
         SELECT owner, ?, ?, ?, ?, unixepoch() FROM candidates WHERE owner = ? AND revision = ?`,
      )
      .bind(actor, token, intent, result, owner, revision),
  );

  const [outcome] = await db.batch(batch);
  return outcome.meta.changes === 1;
}

export type { Recruiter };
