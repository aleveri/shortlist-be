// Smoke test a running local or hosted instance without touching anyone's demo.
import assert from "node:assert/strict";
import type { Profile } from "../contracts/api.ts";

const base = new URL(process.argv[2] || "http://127.0.0.1:8787");
const create = await fetch(new URL("/api/demos", base), {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: "{}",
});
assert.equal(create.status, 201, "Could not create an isolated demo");
const { id } = (await create.json()) as { id: string };
assert.ok(id);
const path = "/api/candidates/k6";
const url = (suffix = "") => new URL(path + suffix + "?demo=" + encodeURIComponent(id), base);
async function profile() {
  const response = await fetch(url(), { headers: { "Cache-Control": "no-cache" } });
  assert.equal(response.status, 200);
  return response.json() as Promise<Profile>;
}
const before = await profile();
const submit = async (recruiterId: string, opening: string) => {
  const draft = before.applications.find((a) => a.opening === opening && a.status === "draft");
  assert.ok(draft);
  const res = await fetch(url("/applications/" + draft.id + "/present"), {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({ recruiterId, summaryTag: before.summaryTag }),
  });
  const body = (await res.json()) as { message?: string; code?: string };
  console.log(recruiterId, opening, res.status, body.message ?? "Presented");
  if (res.status === 409) assert.equal(body.code, "RESERVED_FOR_CLIENT");
  return res.status;
};
const replies = await Promise.all([submit("r1", "o1"), submit("r2", "o3")]);
assert.deepEqual(replies.sort(), [200, 409]);
const result = await profile();
assert.equal(result.applications.length, 2);
assert.deepEqual(result.applications.map((a) => a.status).sort(), ["draft", "presented"]);
console.log(
  "Verified one presentation and one draft.",
  new URL("/?candidate=k6&demo=" + id, base).href,
);
