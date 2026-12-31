import { z } from "zod";
import { historyPageSize } from "../contracts/api.ts";
import { project } from "../domain/policy.ts";
import { contracts, execute, Problem, read } from "./commands.ts";
import { loadRoster, pruneDemos, pruneReceipts, seed } from "./store.ts";

export type ApiHooks = { afterFirstRead?: () => Promise<void> };

const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
const invalid = (message: string) => new Problem(400, "INVALID_REQUEST", message);
const uuid = z.string().uuid();

function methodAllowed(req: Request, allowed: string) {
  if (req.method === allowed) return;
  throw new Problem(405, "METHOD", "Unsupported operation.", { allowed });
}

function requireJson(req: Request) {
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new Problem(415, "UNSUPPORTED_MEDIA_TYPE", "Send a JSON request.");
  }
}

async function body(req: Request) {
  const limit = 32000;
  const tooLarge = new Problem(413, "TOO_LARGE", "Request exceeds 32,000 bytes.");
  if (Number(req.headers.get("content-length")) > limit) throw tooLarge;
  const reader = req.body?.getReader();
  if (!reader) throw invalid("Missing JSON body.");
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
  let raw = "";
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        void reader.cancel().catch(() => {});
        throw tooLarge;
      }
      raw += decoder.decode(value, { stream: true });
    }
    return JSON.parse(raw + decoder.decode());
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw invalid("Invalid JSON.");
  } finally {
    reader.releaseLock();
  }
}

export async function emptyPost(req: Request) {
  methodAllowed(req, "POST");
  requireJson(req);
  z.object({}).strict().parse(await body(req));
}

async function profileResponse(req: Request, profile: ReturnType<typeof project>) {
  // The catalog and history page can change independently of the candidate revision.
  const payload = JSON.stringify(profile);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  const tag = '"' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("") + '"';
  const headers = { ETag: tag, "Cache-Control": "private, no-cache" };
  const validators = req.headers.get("If-None-Match")?.split(",").map(value => value.trim().replace(/^W\//, ""));
  if (validators?.includes(tag) || validators?.includes("*")) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(payload, { headers: { ...headers, "Content-Type": "application/json" } });
}

async function dispatch(req: Request, db: D1Database, hooks: ApiHooks = {}) {
  try {
    const { pathname, searchParams } = new URL(req.url);
    const workspace = searchParams.get("demo") ?? "main";
    if (workspace !== "main" && !uuid.safeParse(workspace).success) {
      throw invalid("Invalid demo ID.");
    }

    const path = pathname.replace(/\/$/, "") || "/";
    if (path === "/api/demos") {
      await emptyPost(req);
      const id = crypto.randomUUID();
      await seed(db, id);
      try {
        await pruneDemos(db);
        await pruneReceipts(db);
      } catch {
        // The scheduled task retries cleanup independently of the committed demo.
        console.warn({ event: "cleanup_deferred" });
      }
      return json({ id }, 201);
    }

    if (path === "/api/candidates") {
      methodAllowed(req, "GET");
      return json(await loadRoster(db, searchParams.get("q") ?? ""));
    }

    const match =
      /^\/api\/candidates\/([\w-]+)(?:\/(summary|applications)(?:\/([\w-]+)\/(present|withdraw))?)?$/.exec(
        path,
      );
    if (!match) throw new Problem(404, "NOT_FOUND", "Unknown endpoint.");

    const [, id, resource, applicationId, verb] = match;
    if (resource === "summary" && verb) throw new Problem(404, "NOT_FOUND", "Unknown endpoint.");
    methodAllowed(req, !resource ? "GET" : resource === "summary" ? "PUT" : "POST");
    if (!resource) {
      const page = searchParams.has("historyPage") ? Number(searchParams.get("historyPage")) : undefined;
      if (page !== undefined && (!Number.isSafeInteger(page) || page < 1 || page > 1000000)) {
        throw invalid("Choose a valid history page.");
      }
      const snapshot = await read(db, workspace, id, "", "", page);
      const profile = project(snapshot.candidate, snapshot.openings, snapshot.clients);
      if (page) profile.history = {
        page,
        pages: Math.max(1, Math.ceil(snapshot.withdrawnCount / historyPageSize)),
        total: snapshot.withdrawnCount + profile.applications.filter(app => app.status !== "withdrawn").length,
      };
      return await profileResponse(req, profile);
    }

    requireJson(req);
    const key = req.headers.get("Idempotency-Key");
    if (!key || !uuid.safeParse(key).success) {
      throw invalid("Include a UUID as Idempotency-Key.");
    }

    const run = (actor: string, command: Parameters<typeof execute>[5]) =>
      execute(db, workspace, id, actor, key, command, hooks.afterFirstRead);

    if (resource === "summary") {
      const { recruiterId, summary } = contracts.summary.parse(await body(req));
      const tag = req.headers.get("If-Match")?.match(/^"([^"]+)"$/)?.[1];
      if (!tag) throw invalid("Supply the quoted summary tag in If-Match.");
      return json(await run(recruiterId, { action: "summary", summary, match: tag }));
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
      const response = json({ code: error.code, message: error.message, ...error.details }, error.status);
      if (error.status === 405 && "allowed" in error.details) {
        response.headers.set("Allow", String(error.details.allowed));
      }
      return response;
    }
    if (error instanceof z.ZodError) {
      return json({ code: "INVALID_REQUEST", message: "Check the recruiter and request fields." }, 400);
    }
    const requestId = crypto.randomUUID();
    console.error({ event: "storage_failure", requestId, method: req.method,
      error: error instanceof Error ? error.name : "Unknown" });
    return json(
      {
        code: "UNAVAILABLE",
        requestId,
        message: "Could not confirm the update. Refresh or retry this request.",
      },
      503,
    );
  }
}

export async function handle(req: Request, db: D1Database) {
  return dispatch(req, db);
}

export function createHandler(db: D1Database, hooks: ApiHooks = {}) {
  return (req: Request) => dispatch(req, db, hooks);
}
