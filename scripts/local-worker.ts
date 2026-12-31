import worker from "../worker.ts";
import { emptyPost } from "../server/http.ts";
import { Problem } from "../server/commands.ts";
import { restore } from "./restore.ts";

export default {
  ...worker,
  async fetch(req: Request, env: Parameters<typeof worker.fetch>[1]) {
    const url = new URL(req.url);
    if (url.pathname !== "/api/reset") return worker.fetch(req, env);
    if (!["localhost", "127.0.0.1"].includes(url.hostname) || req.headers.has("Origin") || url.search) {
      return new Response(null, { status: 403 });
    }
    try {
      await emptyPost(req);
    } catch (error) {
      return new Response(null, { status: error instanceof Problem ? error.status : 400 });
    }
    try {
      await restore(env.DB);
      return Response.json({ restored: true });
    } catch {
      return new Response(null, { status: 503 });
    }
  },
};
