import { z } from "zod";
import type { Roster } from "../contracts/api.ts";
import { project } from "../domain/policy.ts";
import { sample } from "../domain/sample.ts";
import { contracts, execute, Problem, read } from "./commands.ts";
import { pruneDemos, seed } from "./store.ts";

const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
const invalid = (message: string) => new Problem(400, "INVALID_REQUEST", message);
const uuid = z.string().uuid();

async function body(req: Request) {
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json") {
    throw invalid("Send a JSON request.");
  }
  const raw = await req.text();
  if (raw.length > 32000) throw invalid("Request too large.");
  try {
    return JSON.parse(raw);
  } catch {
    throw invalid("Invalid JSON.");
  }
}

export async function handle(req: Request, db: D1Database, afterFirstRead?: () => Promise<void>) {
  try {
    const { pathname, searchParams } = new URL(req.url);
    const workspace = searchParams.get("demo") ?? "main";
    if (workspace !== "main" && !uuid.safeParse(workspace).success) {
      throw invalid("Invalid demo ID.");
    }

    const path = pathname.replace(/\/$/, "") || "/";
    if (req.method === "POST" && path === "/api/demos") {
      z.object({}).strict().parse(await body(req));
      const id = crypto.randomUUID();
      await seed(db, id);
      await pruneDemos(db);
      return json({ id }, 201);
    }

    if (req.method === "GET" && path === "/api/candidates") {
      const query = searchParams.get("q")?.trim().toLowerCase() ?? "";
      const candidates = sample.candidates
        .map(({ id, name, role }) => ({ id, name, role }))
        .filter((candidate) =>
          [candidate.name, candidate.role].some((value) => value.toLowerCase().includes(query)),
        );
      return json({ candidates, recruiters: [...sample.recruiters] } satisfies Roster);
    }

    const match =
      /^\/api\/candidates\/([\w-]+)(?:\/(summary|applications)(?:\/([\w-]+)\/(present|withdraw))?)?$/.exec(
        path,
      );
    if (!match) throw new Problem(404, "NOT_FOUND", "Unknown endpoint.");

    const [, id, resource, applicationId, verb] = match;
    if (req.method === "GET" && !resource) {
      const snapshot = await read(db, workspace, id);
      return json(project(snapshot.candidate, snapshot.openings));
    }

    const key = req.headers.get("Idempotency-Key");
    if (!key || !uuid.safeParse(key).success) {
      throw invalid("Include a UUID as Idempotency-Key.");
    }

    const run = (actor: string, command: Parameters<typeof execute>[5]) =>
      execute(db, workspace, id, actor, key, command, afterFirstRead);

    if (req.method === "PUT" && resource === "summary" && !verb) {
      const { recruiterId, summary } = contracts.summary.parse(await body(req));
      const tag = req.headers.get("If-Match")?.match(/^"([^"]+)"$/)?.[1];
      if (!tag) throw invalid("Supply the quoted summary tag in If-Match.");
      return json(await run(recruiterId, { action: "summary", summary, match: tag }));
    }

    if (req.method !== "POST" || resource !== "applications") {
      throw new Problem(405, "METHOD", "Unsupported operation.");
    }

    const data = await body(req);
    if (verb === "present") {
      const { recruiterId, summaryTag } = contracts.present.parse(data);
      return json(await run(recruiterId, { action: "present", id: applicationId, summaryTag }));
    }
    if (verb === "withdraw") {
      const { recruiterId, expectedStatus } = contracts.withdraw.parse(data);
      return json(await run(recruiterId, { action: "withdraw", id: applicationId, expectedStatus }));
    }

    const { recruiterId, openingId } = contracts.add.parse(data);
    return json(await run(recruiterId, { action: "add", openingId }), 201);
  } catch (error) {
    if (error instanceof Problem) {
      return json({ code: error.code, message: error.message, ...error.details }, error.status);
    }
    if (error instanceof z.ZodError) {
      return json({ code: "INVALID_REQUEST", message: "Check the recruiter and request fields." }, 400);
    }
    console.error("Storage operation failed", error instanceof Error ? error.name : "Unknown");
    return json(
      {
        code: "UNAVAILABLE",
        message: "Could not confirm the update. Refresh or retry this request.",
      },
      503,
    );
  }
}
