import test from "node:test";
import assert from "node:assert/strict";
import { evaluate, hasSummary } from "../domain/policy.ts";
import type { Application, Candidate, Opening, Status } from "../domain/policy.ts";
import { sample } from "../domain/sample.ts";

test("44,928 admissible profile states agree with an independent decision table", () => {
  const jobs = sample.openings;
  const states = [null, "draft", "presented", "withdrawn"] as const;
  let checked = 0;
  for (let bits = 0; bits < 4 ** jobs.length; bits++) {
    const status: (Status | null)[] = jobs.map((_, i) => states[(bits >> (2 * i)) & 3]);
    const held = new Set(jobs.filter((_, i) => status[i] === "presented").map((j) => j.clientId));
    if (held.size > 1) continue;
    const apps: Application[] = [];
    status.forEach((value, i) => {
      if (value)
        apps.push({
          id: String(i),
          status: value,
          opening: jobs[i].id,
          changed: "sample",
          actor: null,
          snapshot: value === "presented" ? "Submitted" : null,
        });
    });
    for (let mask = 0; mask < 2 ** jobs.length; mask++) {
      for (const summary of ["", "Support"]) {
        const candidate: Candidate = {
          ...sample.candidates[0],
          summary,
          summaryTag: "v1",
          applications: apps,
        };
        for (const [i, job] of jobs.entries()) {
          const open = Boolean(mask & (1 << i));
          const opening: Opening = { ...job, status: open ? "open" : "closed" };
          const result = evaluate(candidate, opening, jobs, sample.clients);
          const compatible = open && (!held.size || held.has(job.clientId));
          const active = status[i] === "presented" || status[i] === "draft";
          assert.equal(result.canAdd, compatible && !active);
          assert.equal(result.canPresent, compatible && status[i] === "draft" && summary.length > 0);
          assert.equal(result.canWithdraw, active);
          checked += 3;
        }
      }
    }
  }
  assert.equal(checked, 673920);
});

test("visible Unicode counts, whitespace and formatting alone do not", () => {
  for (const s of [null, "", " \t\n", "\u00a0\u200b\ufeff", "...", "!!!"]) {
    assert.equal(hasSummary(s), false);
  }
  for (const s of ["A", "Résumé", "履歴書", "🧑‍💻", "C++"]) assert.equal(hasSummary(s), true);
});
