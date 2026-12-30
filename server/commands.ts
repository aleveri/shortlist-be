import { z } from "zod";
import { evaluate, reservation, normalizeSummary } from "../domain/policy.ts";
import { commit, hasRecruiter, load, ownerOf, seed } from "./store.ts";
import type { Snapshot, Change } from "./store.ts";

const actor = z.object({
  recruiterId: z.string().min(1),
});

export const contracts = {
  add: actor.extend({ openingId: z.string().min(1) }).strict(),
  present: actor.extend({ summaryTag: z.string().uuid() }).strict(),
  withdraw: actor.extend({ expectedStatus: z.enum(["draft", "presented"]) }).strict(),
  summary: actor.extend({ summary: z.string().max(4000) }).strict(),
};

export type Action = keyof typeof contracts;

type Intent =
  | { action: "add"; openingId: string }
  | { action: "present"; id: string; summaryTag: string }
  | { action: "withdraw"; id: string; expectedStatus: "draft" | "presented" }
  | { action: "summary"; summary: string; match: string };

export class Problem extends Error {
  status: number;
  code: string;
  details: object;

  constructor(status: number, code: string, message: string, details = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function decide({ candidate, openings, clients }: Snapshot, command: Intent): Change {
  if (command.action === "summary") {
    if (command.match !== candidate.summaryTag) {
      throw new Problem(
        412,
        "SUMMARY_CHANGED",
        "The summary has changed. Review the latest version before saving.",
      );
    }
    return { action: "summary", summary: normalizeSummary(command.summary) };
  }

  const application =
    command.action === "add"
      ? undefined
      : candidate.applications.find((item) => item.id === command.id);

  if (command.action !== "add" && !application) {
    throw new Problem(
      404,
      "NOT_FOUND",
      "This application is not on this profile. Refresh the profile.",
    );
  }

  if (application?.status === "withdrawn") {
    throw new Problem(
      409,
      "APPLICATION_WITHDRAWN",
      "Already withdrawn. Add a new draft to apply again.",
    );
  }

  if (command.action === "withdraw") {
    if (application?.status !== command.expectedStatus) {
      throw new Problem(
        409,
        "STATE_CHANGED",
        `This application is now ${application?.status}. Refresh and review it before withdrawing.`,
      );
    }
    return { action: "withdraw", id: command.id };
  }

  if (command.action === "present" && application?.status !== "draft") {
    throw new Problem(409, "ALREADY_PRESENTED", "Already presented. Review the existing presentation.");
  }

  const openingId = command.action === "add" ? command.openingId : application!.opening;
  const opening = openings.find((item) => item.id === openingId);
  if (!opening) throw new Problem(404, "NOT_FOUND", "Opening not found. Refresh the profile.");

  if (command.action === "present" && command.summaryTag !== candidate.summaryTag) {
    throw new Problem(409, "SUMMARY_CHANGED", "Review the updated summary before presenting.");
  }

  const decision = evaluate(candidate, opening, openings, clients);
  const reasons = command.action === "add" ? decision.addBlockers : decision.presentBlockers;
  if (reasons.length) {
    const first = reasons[0];
    throw new Problem(first.code === "SUMMARY_REQUIRED" ? 422 : 409, first.code, first.message, {
      reasons,
      reservation: reservation(candidate.applications, openings, clients),
    });
  }

  if (command.action === "add") {
    return { action: "add", opening: openingId, id: crypto.randomUUID() };
  }
  return {
    action: "present",
    opening: openingId,
    id: command.id,
    summary: candidate.summary,
  };
}

export async function read(
  db: D1Database,
  workspace: string,
  id: string,
  actor = "",
  token = "",
) {
  const fetchState = () => load(db, workspace, id, actor, token);
  let state = await fetchState();
  if (!state && workspace === "main") {
    await seed(db, workspace);
    state = await fetchState();
  }
  if (!state) {
    throw new Problem(
      404,
      "NOT_FOUND",
      "Profile not found. Choose another candidate or start a fresh demo.",
    );
  }
  return state;
}

export async function execute(
  db: D1Database,
  workspace: string,
  candidateId: string,
  actorId: string,
  token: string,
  command: Intent,
  afterFirstRead?: () => Promise<void>,
) {
  if (!(await hasRecruiter(db, actorId))) {
    throw new Problem(400, "INVALID_REQUEST", "Check the recruiter and request fields.");
  }

  const operation = {
    actor: actorId,
    token,
    owner: ownerOf(workspace, candidateId),
    intent: JSON.stringify(command),
  };

  for (let attempt = 0; attempt < 5; attempt++) {
    const state = await read(db, workspace, candidateId, actorId, token);
    if (state.receipt) {
      if (state.receipt.intent !== operation.intent) {
        throw new Problem(
          409,
          "KEY_REUSED",
          "That request ID was used for a different action. Refresh and try again.",
        );
      }
      return JSON.parse(state.receipt.result);
    }

    const change = decide(state, command);
    // Test harnesses may pause here. Production HTTP never supplies this hook.
    if (!attempt && afterFirstRead) await afterFirstRead();

    const result = {
      action: change.action,
      applicationId: "id" in change ? change.id : null,
    };
    if (await commit(db, operation, state.revision, change, JSON.stringify(result))) return result;
  }

  throw new Problem(503, "BUSY", "The profile is busy. Refresh and try again.");
}
