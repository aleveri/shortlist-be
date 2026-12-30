# Shortlist backend

A standalone TypeScript API for a recruiting workspace. It runs on a Cloudflare Worker with a D1 database. The folder contains the eligibility rules, transactional writes, fictional fixtures, migrations and tests. There is no frontend dependency.

## Local setup

Use Node.js 24 and npm. The local Worker and D1 database run on your computer without a cloud account or credentials.

    npm ci
    npm run local

Open [the roster endpoint](http://127.0.0.1:8787/api/candidates) to check the API. Local startup applies migrations, inserts the sample if needed and preserves edits across restarts under `.wrangler/state`. The separate `shortlist-fe` client runs on port 5173.

| Command | Purpose |
| --- | --- |
| `npm run reset` | Stop the local server, run this once and restart it to restore the default sample. Use the root URL without a demo parameter. |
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

Errors include a stable code and message. A reservation conflict returns 409, a stale summary edit returns 412 and a missing summary at presentation returns 422. The versioned response types are in `contracts/api.ts`. Copy that file into the frontend as `app/api/contract.ts` after a contract change. Both folders build independently.

## Deployment

The checked-in database ID is for local development. To deploy your own Worker, create a D1 database and use its ID and database name in a private deployment configuration based on `wrangler.json`. Apply the SQL migrations in `drizzle/` to that database before serving requests. Configure `FRONTEND_ORIGINS` as a comma-separated list of exact allowed origins, including scheme and port. Replace the development values with your deployed frontend origin. Use HTTPS for public access. The frontend can also use a same-origin reverse proxy.

CORS controls which web origins can use the API from a browser. The assessment deliberately has no login. Recruiter IDs are for attribution only. Use fictional data. This local setup leaves the original public demo untouched.

## Decisions and tests

The domain policy in `domain/policy.ts` is used for both the profile and each proposed write. The command handler in `server/commands.ts` loads the state, checks the rules and attempts a conditional update. The storage layer in `server/store.ts` checks the candidate revision in an atomic batch. Only operations that advance it can change an application and save a receipt. A stale writer reloads the current profile and rechecks eligibility. A partial unique index permits only one active application for a candidate and opening.

A candidate can have drafts for several clients. Presentations reserve the candidate until the last presentation for that client is withdrawn. The candidate is the correct boundary because two competing presentations can involve different application records. A stored snapshot preserves the summary that the client saw. Opening availability is stored per workspace, so closing a job in one demo cannot close it in another. Fresh demos are capped so a public link cannot accumulate workspaces without bound. A presentable summary needs a letter, number or symbol; punctuation alone is stored as empty.

Case 8 checks for exactly one successful response, one actionable conflict, one stored presentation and one surviving draft. Other tests cover multiple openings for the same client, simultaneous summary edits, reapplication after withdrawal, invalid input, twelve overlapping requests across three clients, Unicode and restart persistence.

## How I used AI

OpenAI Codex assisted with the domain model, storage, tests and folder split. Its early design assumed PostgreSQL row locks. A conditional revision update and a transactional D1 batch fit the actual storage engine.

HTTP tests caught invisible-only summaries and NUL handling that the first validation rule missed. The suite includes regressions for those cases and for preserving multilingual text.

## Another way

Recruiters could shortlist people into a review queue by client, then choose openings in a single batch. Each selected candidate would be checked independently. People with a new reservation or missing summary would remain in the queue with instructions for resolving the issue.

## Next steps

For use with real data, add authenticated recruiter accounts, workspace permissions and audit logging. Add contract checks across releases and real-time notifications for separate devices. Demo workspaces are already capped; a production deployment should also expire unused receipts.

