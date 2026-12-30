import test from "node:test";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import assert from "node:assert/strict";
import { fixture } from "./harness.ts";

test("the live CLI can race a running HTTP server without changing shared profiles", async (t) => {
  const h = await fixture(t);
  const peter = await h.profile("k6");
  const { stdout } = await promisify(execFile)(process.execPath, ["scripts/live-case8.ts", h.base]);
  assert.match(stdout, /Verified one presentation and one draft/);
  assert.deepEqual((await h.profile("k6")).applications, peter.applications);
});
