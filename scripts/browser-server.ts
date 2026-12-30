import { createServer } from "node:http";
import { openDatabase } from "./storage.ts";
import worker from "../worker.ts";

// A disposable D1 instance keeps browser tests away from persistent demo data.
const database = await openDatabase();
const origin = "http://127.0.0.1:5189";
const server = createServer(async (req, res) => {
  try {
    const parts: Buffer[] = [];
    for await (const chunk of req) parts.push(chunk);
    const request = new Request("http://127.0.0.1:8799" + req.url, {
      method: req.method, headers: req.headers as Record<string, string>,
      body: parts.length ? Buffer.concat(parts) : undefined,
    });
    const response = await worker.fetch(request, { DB: database.db, FRONTEND_ORIGINS: origin });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(await response.text());
  } catch (error) {
    console.error(error);
    res.writeHead(500).end();
  }
});
server.listen(8799, "127.0.0.1");
async function stop() {
  server.close();
  await database.close();
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
