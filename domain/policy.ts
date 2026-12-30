import { sample } from "./sample.ts";

import type {
  Application,
  Blocker,
  Candidate,
  Job,
  Opening,
  Profile,
  Reservation,
} from "../contracts/api.ts";

export type {
  Application,
  Blocker,
  Candidate,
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

function catalogOpening(id: string) {
  const opening = sample.openings.find((item) => item.id === id);
  if (!opening) throw new Error(`Unknown opening ${id}`);
  return opening;
}

export function clientName(id: string) {
  const client = sample.clients.find((item) => item.id === id);
  if (!client) throw new Error(`Unknown client ${id}`);
  return client.name;
}

export function presentedClientIds(apps: Application[]) {
  return new Set<string>(
    apps
      .filter((application) => application.status === "presented")
      .map((application) => catalogOpening(application.opening).clientId),
  );
}

export function reservation(apps: Application[]): Reservation | null {
  const presented = apps.filter((application) => application.status === "presented");
  if (!presented.length) return null;
  const clientId = catalogOpening(presented[0].opening).clientId;
  return {
    clientId,
    name: clientName(clientId),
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

// The read model and commands use this same policy. Reasons are ordered by
// what can actually resolve the block. A closed job stays closed after release.
export function evaluate(candidate: Candidate, opening: Opening): Job {
  const held = reservation(candidate.applications);
  const reservedClients = presentedClientIds(candidate.applications);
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

  // A healthy profile is reserved for one client. If stored data ever lists
  // more than one, keep every presented client eligible and block the rest.
  if (held && reservedClients.size > 0 && !reservedClients.has(opening.clientId)) {
    const blocker = reservationBlocker(candidate, held);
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
    client: clientName(opening.clientId),
    active: active ?? null,
    canAdd: add.length === 0,
    addBlockers: add,
    canPresent: active?.status === "draft" && present.length === 0,
    presentBlockers: active?.status === "draft" ? present : [],
    canWithdraw: Boolean(active),
  };
}

export function project(candidate: Candidate, openings: Opening[]): Profile {
  return {
    ...candidate,
    reservation: reservation(candidate.applications),
    openings: openings.map((opening) => evaluate(candidate, opening)),
  };
}
