import { sql } from "drizzle-orm";
import {
  sqliteTable,
  text,
  integer,
  check,
  uniqueIndex,
  index,
  primaryKey,
} from "drizzle-orm/sqlite-core";

// Catalog records live in the database. Opening availability is stored per
// workspace so one demo cannot close a job for every other demo.
export const clients = sqliteTable("clients", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
});

export const recruiters = sqliteTable("recruiters", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
});

export const openings = sqliteTable(
  "openings",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id")
      .references(() => clients.id),
    title: text("title").notNull().default(""),
    status: text("status").notNull(),
  },
  (table) => [check("opening_status", sql`${table.status} in ('open','closed')`)],
);

export const workspaces = sqliteTable("workspaces", {
  id: text("id").primaryKey(),
  created: text("created").notNull(),
  lastActive: integer("last_active").notNull().default(0),
});

export const workspaceOpenings = sqliteTable(
  "workspace_openings",
  {
    workspace: text("workspace")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    openingId: text("opening_id")
      .notNull()
      .references(() => openings.id),
    status: text("status").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workspace, table.openingId] }),
    check("workspace_opening_status", sql`${table.status} in ('open','closed')`),
  ],
);

export const candidates = sqliteTable("candidates", {
  owner: text("owner").primaryKey(), // demo ID + candidate ID
  personId: text("person_id").notNull().default(""),
  name: text("name").notNull().default(""),
  role: text("role").notNull().default(""),
  summary: text("summary").notNull(),
  summaryTag: text("summary_tag").notNull(),
  revision: text("revision").notNull(),
});

export const applications = sqliteTable(
  "applications",
  {
    id: text("id").primaryKey(),
    owner: text("owner")
      .notNull()
      .references(() => candidates.owner, { onDelete: "cascade" }),
    opening: text("opening")
      .notNull()
      .references(() => openings.id),
    status: text("status").notNull(),
    snapshot: text("snapshot"),
    actor: text("actor"),
    changed: text("changed").notNull(),
  },
  (table) => [
    check("valid_status", sql`${table.status} in ('draft','presented','withdrawn')`),
    check(
      "summary_sent",
      sql`${table.status} <> 'presented' or length(trim(coalesce(${table.snapshot}, ''))) > 0`,
    ),
    uniqueIndex("active_per_opening")
      .on(table.owner, table.opening)
      .where(sql`${table.status} in ('draft','presented')`),
    index("application_history").on(table.owner),
  ],
);

export const receipts = sqliteTable(
  "receipts",
  {
    owner: text("owner")
      .notNull()
      .references(() => candidates.owner, { onDelete: "cascade" }),
    actor: text("actor").notNull(),
    token: text("token").notNull(),
    intent: text("intent").notNull(),
    createdAt: integer("created_at").notNull().default(0),
    result: text("result").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.owner, table.actor, table.token] }),
    index("receipt_age").on(table.createdAt),
  ],
);
