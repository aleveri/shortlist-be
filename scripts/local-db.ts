import { restore } from "./restore.ts";
import { openDatabase } from "./storage.ts";
import { pruneReceipts, seed } from "../server/store.ts";

const reset = process.argv.includes("--reset");

async function resetRunningServer() {
  try {
    const response = await fetch("http://127.0.0.1:8787/api/reset", {
      method: "POST",
      signal: AbortSignal.timeout(10000),
      redirect: "error",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    if (!response.ok || (await response.json() as { restored?: boolean }).restored !== true) {
      throw new Error("Local reset was not confirmed. Check the server on port 8787.");
    }
    return true;
  } catch (error) {
    if (error instanceof Error && (error.cause as NodeJS.ErrnoException)?.code === "ECONNREFUSED") return false;
    throw error;
  }
}

if (reset && await resetRunningServer()) {
  console.log("Local default demo restored.");
} else {
  const database = await openDatabase(true);
  try {
    if (reset) await restore(database.db);
    else await seed(database.db, "main");
    await pruneReceipts(database.db);
    console.log(reset ? "Local default demo restored." : "Local database ready.");
  } finally {
    await database.close();
  }
}
