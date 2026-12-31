import type {
  Application,
  Blocker,
  Candidate,
  Client,
  Job,
  Opening,
  Profile,
  Reservation,
} from "../contracts/api.ts";

export type {
  Application,
  Blocker,
  Candidate,
  Client,
  Job,
  Opening,
  Profile,
  Status,
} from "../contracts/api.ts";

export function hasSummary(value: string | null) {
  // Test a copy so joined emoji and accents survive in the stored summary.
  // Letters, numbers and symbols count. Punctuation alone is not a summary.
  const visible = (value ?? "").replace(/[\p{Default_Ignorable_Code_Point}\u2800]/gu, "");
  return /[\p{L}\p{N}\p{S}]/u.test(visible);
}

export function normalizeSummary(value: string) {
  // SQLite length() stops at NUL. Preserve line breaks and tabs while replacing
  // other control characters and isolated surrogate code units with spaces.
  const text = value
    .replace(/[\p{Cc}\p{Cs}]/gu, (ch) => (/[\t\n\r]/.test(ch) ? ch : " "))
    .trim();
  return hasSummary(text) ? text : "";
}

export function clientName(clients: readonly Client[], id: string) {
  const client = clients.find((item) => item.id === id);
  if (!client) throw new Error(`Unknown client ${id}`);
  return client.name;
}

function openingById(openings: readonly Opening[], id: string) {
  const opening = openings.find((item) => item.id === id);
  if (!opening) throw new Error(`Unknown opening ${id}`);
  return opening;
}

export function presentedClientIds(apps: Application[], openings: readonly Opening[]) {
  return new Set(
    apps
      .filter((application) => application.status === "presented")
      .map((application) => openingById(openings, application.opening).clientId),
  );
}

export function reservation(
  apps: Application[],
  openings: readonly Opening[],
  clients: readonly Client[],
): Reservation | null {
  const presented = apps.filter((application) => application.status === "presented");
  if (!presented.length) return null;
  const reserved = presentedClientIds(presented, openings);
  if (reserved.size !== 1) return null;
  const clientId = [...reserved][0];
  return {
    clientId,
    name: clientName(clients, clientId),
    applicationIds: presented.map((application) => application.id),
  };
}

function reservationBlocker(candidate: Candidate, held: Reservation): Blocker {
  const count = held.applicationIds.length;
  const presentations = count === 1 ? "the presentation" : `all ${count} presentations`;
  return {
    code: "RESERVED_FOR_CLIENT",
    action: "reservation",
    shortMessage: `Release from ${held.name} first.`,
    message: `Reserved for ${held.name}. Withdraw ${presentations} for that client to release ${candidate.name}.`,
  };
}

function conflictBlocker(
  candidate: Candidate,
  openings: readonly Opening[],
  clients: readonly Client[],
): Blocker {
  const held = reservation(candidate.applications, openings, clients);
  if (held) return reservationBlocker(candidate, held);
  const names = [...presentedClientIds(candidate.applications, openings)].map((id) =>
    clientName(clients, id),
  );
  return {
    code: "RESERVED_FOR_CLIENT",
    action: "reservation",
    shortMessage: "Release the current presentations first.",
    message: `Reserved for ${names.join(" and ")}. Withdraw those presentations to release ${candidate.name}.`,
  };
}

// The read model and commands use this same policy. Reasons are ordered by
// what can actually resolve the block. A closed job stays closed after release.
export function evaluate(
  candidate: Candidate,
  opening: Opening,
  openings: readonly Opening[],
  clients: readonly Client[],
): Job {
  const reservedClients = presentedClientIds(candidate.applications, openings);
  const active = candidate.applications.find(
    (application) => application.opening === opening.id && application.status !== "withdrawn",
  );
  const shared: Blocker[] = [];
  if (opening.status === "closed") {
    shared.push({
      code: "OPENING_CLOSED",
      message: "This opening is closed. Choose another open job.",
      action: "choose",
    });
  }

  const add = [...shared];
  const present = [...shared];
  if (active) {
    const draft = active.status === "draft";
    add.push({
      code: draft ? "ALREADY_DRAFT" : "ALREADY_PRESENTED",
      message: draft
        ? "A draft already exists. Review or withdraw it."
        : "Already presented. Withdraw before adding again.",
      action: "review",
    });
  }

  if (reservedClients.size > 1 || (reservedClients.size === 1 && !reservedClients.has(opening.clientId))) {
    const blocker = conflictBlocker(candidate, openings, clients);
    add.push(blocker);
    present.push(blocker);
  }

  if (!hasSummary(candidate.summary)) {
    present.push({
      code: "SUMMARY_REQUIRED",
      action: "edit",
      message: "Add a summary before presenting this candidate.",
    });
  }

  return {
    ...opening,
    client: clientName(clients, opening.clientId),
    active: active ?? null,
    canAdd: add.length === 0,
    addBlockers: add,
    canPresent: active?.status === "draft" && present.length === 0,
    presentBlockers: active?.status === "draft" ? present : [],
    canWithdraw: Boolean(active),
  };
}

export function project(candidate: Candidate, openings: readonly Opening[], clients: readonly Client[]): Profile {
  return {
    ...candidate,
    reservation: reservation(candidate.applications, openings, clients),
    openings: openings.map((opening) => evaluate(candidate, opening, openings, clients)),
  };
}
