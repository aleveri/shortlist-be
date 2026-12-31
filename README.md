# Shortlist backend

[Open the live demo](https://shortlist-aleveri.pages.dev/)

Choose **Fresh demo** to start each case with the original sample data. No sign-in is required. Use fictional information only.

Use the [recruiter interface](https://github.com/aleveri/shortlist-fe) alongside this API.

A standalone TypeScript API for a recruiting workspace. It runs on a Cloudflare Worker with a D1 database. The folder contains the eligibility rules, transactional writes, fictional fixtures, migrations and tests. There is no frontend dependency.

## Local setup

Use Node.js 24 and npm. The local Worker and D1 database run on your computer without a cloud account or credentials.

    npm ci
    npm run local

Open [the roster endpoint](http://127.0.0.1:8787/api/candidates) to check the API. Local startup applies migrations, inserts the sample if needed and preserves edits across restarts under `.wrangler/state`. The separate `shortlist-fe` client runs on port 5173.

| Command | Purpose |
| --- | --- |
| `npm run reset` | Restore the default sample. Works while the local server is running. Use the root URL without a demo parameter. |
| `npm test` | Run the rule, storage, concurrency, routing and origin tests with disposable databases |
| `npm run case8` | Force Dana and Omar to read the same unreserved version before writing over HTTP |
| `npm run case8:live` | Send two parallel requests to port 8787 in a fresh workspace |
| `npm run case8:live -- http://localhost:5173` | Exercise the same live scenario through the running frontend proxy |
| `npm run lint` | Lint with zero warnings allowed |
| `npm run typecheck` | Check TypeScript |
| `npm run build` | Type-check and bundle the Worker in `dist/` with Wrangler's dry run |
| `npm run db:generate` | Generate SQL after editing the Drizzle schema |

## HTTP interface

All request bodies use JSON. Supply a new UUID in `Idempotency-Key` for each candidate mutation. A retry of the same operation must reuse its key and body. Use recruiter ID `r1` or `r2` in `recruiterId`. Append `?demo=<uuid>` consistently to profile reads and mutations to select an isolated workspace.

| Method | Path | Input |
| --- | --- | --- |
| GET | `/api/candidates` | Optional `q` for name or role. Returns candidates and recruiters. |
| GET | `/api/candidates/{id}` | Returns summary version, applications, reservation and job decisions. |
| POST | `/api/demos` | Empty JSON object creates a new sample workspace. |
| PUT | `/api/candidates/{id}/summary` | `recruiterId`, `summary` and a quoted `If-Match` header containing the current summary tag. |
| POST | `/api/candidates/{id}/applications` | `recruiterId`, `openingId` |
| POST | `/api/candidates/{id}/applications/{appId}/present` | `recruiterId`, `summaryTag` |
| POST | `/api/candidates/{id}/applications/{appId}/withdraw` | `recruiterId`, `expectedStatus` set to draft or presented |

Errors include a stable code and message. A reservation conflict returns 409, a stale summary edit returns 412 and a missing summary at presentation returns 422. The shared Zod schemas and inferred types are in `contracts/api.ts`. After a contract change, run `npm run sync-contract` in `shortlist-fe`. Both folders build independently.

## Deployment

The assessment demo serves the built frontend and the Worker API together on Cloudflare Pages. Requests to `/api/*` use the D1 binding `DB`. Demo creation runs cleanup. The hourly trigger applies to standalone Worker deployments.

To verify the concurrent case on the hosted API in an isolated demo, run `npm run case8:live -- https://shortlist-aleveri.pages.dev`.

The checked-in database ID is for local development. To deploy your own Worker, create a D1 database and use its ID and database name in a private deployment configuration based on `wrangler.json`. Apply the SQL migrations in `drizzle/` to that database before serving requests. Configure `FRONTEND_ORIGINS` as a comma-separated list of exact allowed origins, including scheme and port. Replace the development values with your deployed frontend origin. Use HTTPS for public access. The frontend can also use a same-origin reverse proxy.

CORS controls which web origins can use the API from a browser. The assessment deliberately has no login. Recruiter IDs are for attribution only. Use fictional data. This local setup leaves the original public demo untouched.

## Decisions and tests

The domain policy in `domain/policy.ts` is used for both the profile and each proposed write. The command handler in `server/commands.ts` loads the state, checks the rules and attempts a conditional update. The storage layer in `server/store.ts` checks the candidate revision in an atomic batch. Only operations that advance it can change an application and save a receipt. A stale writer reloads the current profile and rechecks eligibility. A partial unique index permits only one active application for a candidate and opening.

A candidate can have drafts for several clients. Presentations reserve the candidate until the last presentation for that client is withdrawn. The candidate is the correct boundary because two competing presentations can involve different application records. A stored snapshot preserves the summary that the client saw. Clients, recruiters, opening titles and candidate identity live in D1. Opening availability is stored per workspace, so closing a job in one demo cannot close it in another. Recent demos stay available while reviewers are active. Idempotency receipts are eligible for cleanup after 24 hours. A presentable summary needs a letter, number or symbol; punctuation alone is stored as empty.

Case 8 checks for exactly one successful response, one actionable conflict, one stored presentation and one surviving draft. Other tests cover multiple openings for the same client, simultaneous summary edits, reapplication after withdrawal, invalid input, twelve overlapping requests across three clients, Unicode and restart persistence.

## How I used AI

OpenAI Codex assisted with the domain model, storage, tests and folder split. Its early design assumed PostgreSQL row locks. A conditional revision update and a transactional D1 batch fit the actual storage engine.

Cursor with Grok was used later for review, catalog storage, receipt lifetime, demo expiry, history paging and the remaining schema cleanup. HTTP tests caught invisible-only summaries and NUL handling that the first validation rule missed. The suite includes regressions for those cases and for preserving multilingual text.

One generated migration tried to rebuild `openings` by dropping the old table. D1 keeps foreign keys enabled, so that statement failed while applications still referenced the catalog. The checked-in migration rebuilds the child tables in the same batch and keeps the sample history.

## Another way

Recruiters could shortlist people into a review queue by client, then choose openings in a single batch. Each selected candidate would be checked independently. People with a new reservation or missing summary would remain in the queue with instructions for resolving the issue.

## Next steps

For use with real data, add authenticated recruiter accounts, workspace permissions and audit logging. Add real-time notifications for separate devices. Monitor receipt cleanup volume as traffic grows.


## Operations and recovery

Apply migrations in filename order before deploying the Worker. Migration 0002 timestamps existing receipts at upgrade time. Migration 0003 fills in catalog data for existing sample profiles without changing summaries or application history. Migration 0004 initializes activity timestamps. Migration 0005 requires every opening to belong to a client and removes the unused catalog status column. Availability stays on `workspace_openings`. Local startup runs pending migrations automatically.

The default workspace never expires. Profile reads and commands refresh demo activity at most once a minute. Cleanup protects the last 24 hours of activity, keeps the 40 most recently used demos beyond that window and removes demos idle for seven days. Each pass removes at most 40 workspaces. This is a soft limit. Public deployments with sustained traffic should also rate limit demo creation.

Add `historyPage=1` to a profile URL for 20 withdrawn applications per page, ordered by creation with the newest first. Active applications appear on every page so every reservation remains actionable. The optional history field reports the current page, page count and total application count. Omitting the parameter preserves the original full response.

If existing data shows presentations to different clients, adding and presenting are blocked until withdrawals restore a single reservation. If a request is replayed, the original receipt confirms the earlier operation. Check the latest profile before reporting the current status. Summary receipts include the revision saved by the original write.

Use the same request key, recruiter, candidate and body for retries within 24 hours in an existing workspace. After that window, reload the profile and reconcile the action before resubmitting. The hourly trigger at minute 17 removes up to 1,000 eligible receipts per run. Demo creation and local initialization also run cleanup. Repeated cleanup counts of 1,000 indicate a possible backlog. Deleting a demo also removes its receipts.

Only the local development entry point accepts CLI requests to `POST /api/reset` on loopback. Use `npm run reset`. The deployment bundle excludes the endpoint and restore logic.

Profile reads support `If-None-Match` with the ETag of the exact profile and history page. A match returns an empty 304. Summary writes still require the independent summary tag.

JSON requests are limited to 32,000 bytes. The API returns 413 for oversized bodies, 415 for unsupported media types and 405 with Allow for unsupported methods. For an unexpected storage failure, match the 503 response requestId with the storage_failure event in Worker logs. The event excludes summary text, request bodies and idempotency keys.

`npm test` runs the rule, storage, concurrency, routing and origin checks. GitHub Actions runs lint, tests, type checking and a dry-run Worker build on pushes and pull requests.
