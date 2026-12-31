import { openDatabase } from "./storage.ts";
import { pruneReceipts, seed } from "../server/store.ts";

const reset = process.argv.includes("--reset");

async function resetRunningServer() {
  try {
    const response = await fetch("http://127.0.0.1:8787/api/reset", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    return response.ok;
  } catch {
    return false;
  }
}

if (reset && await resetRunningServer()) {
  console.log("Local default demo restored.");
} else {
  const database = await openDatabase(true);
  try {
    await seed(database.db, "main", reset);
    await pruneReceipts(database.db);
    console.log(reset ? "Local default demo restored." : "Local database ready.");
  } finally {
    await database.close();
  }
}
