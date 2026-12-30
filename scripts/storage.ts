import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { Miniflare } from "miniflare";
import workerConfig from "../wrangler.json" with { type: "json" };

// Match the D1 identity in wrangler.json. Tests use disposable storage.
export async function openDatabase(persistent: boolean | string = false) {
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('Test database'); } };",
    d1Databases: { DB: workerConfig.d1_databases[0].database_id },
    d1Persist:
      typeof persistent === "string"
        ? persistent
        : persistent
          ? resolve(".wrangler/state/v3/d1")
          : false,
    cf: false,
  });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  try {
    await db.prepare("CREATE TABLE IF NOT EXISTS local_migrations (name TEXT PRIMARY KEY)").run();
    for (const name of (await readdir("drizzle")).filter((f) => f.endsWith(".sql")).sort()) {
      if (await db.prepare("SELECT 1 FROM local_migrations WHERE name = ?").bind(name).first())
        continue;
      const sql = await readFile(resolve("drizzle", name), "utf8");
      const queries = sql
        .split("--> statement-breakpoint")
        .map((s) => s.trim())
        .filter(Boolean);
      await db.batch([
        ...queries.map((s) => db.prepare(s)),
        db.prepare("INSERT INTO local_migrations VALUES (?)").bind(name),
      ]);
    }
  } catch (e) {
    await mf.dispose();
    throw e;
  }
  return { db, close: () => mf.dispose() };
}
