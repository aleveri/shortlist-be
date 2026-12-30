import { openDatabase } from "./storage.ts";
import { pruneReceipts, seed } from "../server/store.ts";

const reset = process.argv.includes("--reset");
const database = await openDatabase(true);
try {
  await seed(database.db, "main", reset);
  await pruneReceipts(database.db);
  console.log(reset ? "Local default demo restored." : "Local database ready.");
} finally {
  await database.close();
}
