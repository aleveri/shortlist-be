import { pruneDemos, pruneReceipts } from "./server/maintenance.ts";
import { handle } from "./server/http.ts";

type Env = { DB: D1Database; FRONTEND_ORIGINS?: string };

const methods = ["GET", "POST", "PUT"];
const headers = ["content-type", "idempotency-key", "if-match", "if-none-match"];
const split = (value?: string | null) =>
  (value ?? "").split(",").map((item) => item.trim()).filter(Boolean);

function forbidden() {
  return Response.json(
    { code: "ORIGIN_DENIED", message: "This frontend origin or request is not allowed." },
    { status: 403, headers: { Vary: "Origin", "Cache-Control": "no-store" } },
  );
}

// Browser clients may run on a separate host. Reject an unlisted origin before
// dispatching any request. CLI clients do not send an Origin header.
export default {
  async scheduled(_event: ScheduledController, env: Env) {
    await pruneDemos(env.DB);
    const result = await pruneReceipts(env.DB);
    console.info({ event: "receipt_cleanup", removed: result.meta.changes });
  },
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get("Origin");
    if (
      origin !== null &&
      (origin === "null" || !origin ||
        (origin !== new URL(request.url).origin && !split(env.FRONTEND_ORIGINS).includes(origin)))
    ) {
      return forbidden();
    }

    if (request.method === "OPTIONS") {
      const method = request.headers.get("Access-Control-Request-Method") ?? "";
      const asked = split(request.headers.get("Access-Control-Request-Headers"));
      if (!origin || !methods.includes(method) || asked.some((key) => !headers.includes(key.toLowerCase()))) {
        return forbidden();
      }
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": origin,
          "Access-Control-Allow-Methods": methods.join(", "),
          "Access-Control-Allow-Headers": headers.join(", "),
          "Access-Control-Max-Age": "600",
          Vary: "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
        },
      });
    }

    const response = await handle(request, env.DB);
    response.headers.set("Vary", "Origin");
    if (origin) {
      response.headers.set("Access-Control-Allow-Origin", origin);
      response.headers.set("Access-Control-Expose-Headers", "ETag");
    }
    return response;
  },
};
