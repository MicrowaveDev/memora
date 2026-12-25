# Memora materials library: agent CLI and read-only website

Status: independently reviewed twice; mandatory findings resolved and confirmed. Ready for implementation subject to the explicit deployment prerequisites. The status above records the design review. Track implementation, checks and prerequisites in [materials-library-progress.md](materials-library-progress.md).

The [Live search proposal](#follow-up--prepared-matches-for-live-5) is a separate planning item. Existing API behavior remains unchanged.

## Contents

1. [Owner requirements](#owner-requirements)
2. [Smallest architecture](#smallest-architecture)
3. [Document and block contract](#document-and-block-contract)
4. [Agent workflow](#agent-workflow)
5. [Indexing and retrieval](#indexing-and-retrieval)
6. [Read-only website](#read-only-website)
7. [Access and hosting](#access-and-hosting)
8. [Delivery steps](#delivery-steps)
9. [Acceptance and open decisions](#acceptance-and-open-decisions)
10. [Review record](#review-record)

## Owner requirements

- Agent manages material through a CLI using a token saved in local `.env`.
- Website is for signing in, reading prepared questions/answers and project descriptions, and filtering by keywords in the left sidebar. It does not upload/edit/delete content.
- Two document types: `questions_answers` and `project`, sharing storage/import/search. Keywords belong to **each Q&A or project section**, not the whole document.
- A block may have multiple keywords; the agent supplies them. No automatic taxonomy/classifier is requested.
- Uploaded/updated material updates embeddings. Pika asks Memora for relevant context, then calls Groq directly. Empty endpoint preserves existing suggestions.
- Private personal material and credentials must not enter tracked examples, tests, screenshots, issues or logs. Use invented content in implementation evidence; content deliberately requested by an authenticated CLI `get/search` is a command result, not permission to duplicate it into logs.

These requirements supersede the earlier fixed eight-question scope. They do not authorize deploying to an unspecified server, inventing credentials or replacing an active Pika call. The current local working installation remains usable during development.

## Smallest architecture

Extend the existing Fastify/TypeScript Memora app and PostgreSQL/pgvector. One process serves the read-only website, its read APIs, token-authenticated management/search APIs, and static assets on one origin. No separate SPA framework, SDK service, Redis, external vector store, learning memory, worker fleet or account-management product.

Use one **MaterialDocument** table for source documents. Its small metadata columns are `id`, unique stable `key`, `title`, `type`, `revision`, `payloadHash`, `indexFingerprint`, `payload` (validated canonical JSON), and timestamps. The payload holds the ordered source blocks. Existing `Memory` rows are the derived searchable index, marked by a fixed materials corpus plus document id/block key, source title and embedding-input hash/model. Do not add a second block table or duplicate a second search engine. UI reads canonical source; embeddings/search read the derived index. A single importer owns both and commits them together.

JSON source plus derived text/vector rows is deliberate: it preserves an editable agent round-trip without parsing rendered Markdown back into questions/sections. Source truth is the validated document payload; derived index rows are never edited independently. The repository remains the only SQL/Prisma owner.

Keep normal proxy/legacy interview modes intact. Add a narrowly selected materials-service mode; only that mode serves the library/authenticated APIs and never exposes automatic conversation learning. Use a separate local development database and port while the existing eight-block service runs. New hosted deployment has its own database/config; do not point reset/evaluation commands at either prepared database.

## Document and block contract

The agent converts existing Markdown/text into this JSON file. The human does not have to author JSON or enter keywords manually in a web form. No new YAML/PDF/Word parsing dependency is needed in the server/CLI MVP.

```json
{
  "key": "sample-preparation",
  "title": "Sample preparation",
  "type": "questions_answers",
  "blocks": [
    {
      "key": "execution-deadlines",
      "title": "How did you handle stalled work?",
      "body": "Invented answer, including any follow-ups as Markdown.",
      "keywords": ["backend", "timeouts", "reliability"]
    }
  ]
}
```

For `project`, the same block shape uses section titles such as “My contribution” or “Failure recovery”; `body` contains the description. A Q&A title is the question, body is the answer and nested follow-ups. No question/answer inference model, universal knowledge graph or separate project schema.

- Document/block keys are stable human-readable identifiers; block keys are unique within their document. Titles may change without changing identity. No numeric 1–8 identity restriction.
- First-release limits: 1 MiB UTF-8 upload, 100 blocks/document, nonempty title/body, title at most 300 characters, body at most 10,000 characters, at most 20 nonempty keywords/block of at most 60 characters. Reject oversized blocks clearly instead of silently truncating authored source.
- Normalize line endings and outer whitespace; preserve the authored Markdown body. Keywords are trimmed, case-folded and deduplicated; the website displays that consistent normalized spelling. No aliases, hierarchy, language translation or LLM tagging.
- Empty keywords are allowed: show an **Untagged** sidebar item so the block remains discoverable. Empty documents are rejected; removal is explicit.
- `MaterialDocument.payload` stores the normalized input. Index text is a deterministic title plus body, with a single documented serialization. Store the embedding-input hash and exact model/dimensions so keyword/title-only changes have defined behavior.

## Agent workflow

Provide one CLI in this repository, runnable as `node dist/cli.js` or a package-script alias; do not require publishing/installing an npm package to use it. Configuration is explicit `--env-file <path>` (default current-directory `.env`), with process env taking precedence. Do not search arbitrary parent/home directories for credentials.

```dotenv
MEMORA_URL=https://materials.example.invalid
MEMORA_TOKEN=<management-token>
```

```text
memora materials list
memora materials get sample-preparation
memora materials put ./sample-preparation.json --if-revision 0
memora materials put ./sample-preparation.json --if-revision 3
memora materials remove sample-preparation --if-revision 4
memora search "How did you handle a task that hangs?"
```

`memora` above names the CLI entry point, not a promised global installation. Revision zero creates only; updates/deletes require the revision read by the agent. A stale different-payload write returns conflict rather than overwriting newer user facts. The exception is a retry whose exact normalized payload and index fingerprint already match the committed version: return its current revision as an unchanged success, even if the supplied revision is old. The agent reads, edits, submits and handles other conflicts explicitly; the server never merges/summarizes personal facts itself.

Freeze the round-trip: `get` returns `{ "revision": 3, "document": <canonical document> }`; the agent writes that `document` value to its edited input file and supplies `--if-revision 3`. The HTTP PUT body is `{ "expectedRevision": 3, "document": <canonical document> }`; path key must match document key. Success returns `{ "key": "...", "revision": 4, "changed": true, "embeddingCounts": { "generated": 1, "reused": 3, "removed": 0 } }`. A no-op returns the actual current revision with `changed: false` and no provider call. DELETE body contains only `expectedRevision`. There is no wrapper guessing or separate export format.

Commands return one JSON result on stdout and a nonzero exit code on failure. `list` shows metadata; `get/search` return only the requested content. Fixed error codes/status and numeric progress/counts go to stderr; never print tokens, raw provider bodies or arbitrary server error payloads. Token is sent through Authorization, never a CLI argument or URL. `--help` includes the source schema/example and common recovery cases.

Management APIs, scoped to this one owner library:

- `GET /api/materials`, `GET /api/materials/:key` — list/get source and revision.
- `PUT /api/materials/:key` — validate source and expected revision; return committed revision and added/changed/reused/removed block counts.
- `DELETE /api/materials/:key` — require expected revision; remove only that document and its index in one transaction.
- `POST /v1/materials/search` — bounded retrieval, usable with search-only or management token.

No separate create/update endpoints, live editing, multipart original-file store, export subsystem or CRUD web forms. `get` already provides a source round-trip.

## Indexing and retrieval

Keep writes **synchronous and bounded**: the CLI waits for indexing and final commit. Proposed server deadline 60 s and client 65 s; one upload at a time is sufficient for the agent workflow. Batch only changed embedding inputs through the existing provider. No background job/status queue or automatic retries.

1. Validate complete payload, size, unique keys, current revision and embedding configuration before provider spend.
2. Compare stable keys/hashes with the committed document. Reuse requires the exact embedding model, dimensions (the current `vector(1536)`), deterministic text-serialization version and input hash to match. Store that configuration fingerprint explicitly. Pin this library to its configured model/1536; mismatch refuses update/search with a clear reindex/calibration error, never silent reuse, mixed vectors or automatic model migration. Keyword-only/reordering/document-title changes update source/metadata without embeddings when block index text is unchanged; changing a block title/body regenerates that input.
3. Generate all required replacement embeddings outside a database transaction; validate vectors/count/model. Provider failure, timeout or disconnect **before commit** leaves the old source/index readable. A first failed upload never publishes a partial new document.
4. In one short transaction acquire write ownership with a database compare-and-swap: conditional UPDATE/DELETE on document key **and expected revision**, checking the affected row count, or an equivalent row lock covering all writes. A read-then-unconditional-write is insufficient. Creation uses the unique document key and maps a concurrent creation to conflict. Only a successful guard may replace source/derived rows and advance revision; any later failure rolls back the entire transaction. Reuse retained vectors; remove missing blocks; never touch another document.
5. If the guard loses a race, re-read the committed document: an exact payload plus fingerprint match is unchanged success; otherwise return conflict and let the agent resolve it. Same already-committed payload is a no-op before provider spend too, including a retry after a lost success reply. If the commit succeeded but its reply was lost, the CLI outcome is unknown until `get` or a same-payload retry confirms it; do not claim the old revision is still active. Failure before commit may require another provider call on manual retry; no exactly-once billing or distributed idempotency/cancellation framework is promised.

Browser shows only committed documents, their last-updated time and revision. It continues to show the old committed version during indexing. CLI waiting/error reporting is sufficient; a persistent browser “indexing job” panel is not needed for this MVP. After a successful agent update the reader refreshes the page; no WebSocket/polling infrastructure.

Reuse existing semantic/keyword candidate retrieval and ranking. Materials mode must apply a fixed materials corpus predicate in **both SQL candidate queries before limits**, excluding generic proxy and legacy eight-question rows; do not filter top-K after ranking or duplicate the ranker. The fixed caller-owned corpus filter is the only necessary addition to the existing repository/search options.

Remove the old “search exactly eight candidates” assumption for this route. Candidate flow is scoped SQL retrieval → bounded vector/lexical union → existing rank → semantic cutoff → final top three. In particular, existing `MemorySearchService.search` slices before return: request enough ranked candidates to cover the bounded union (existing pool 20 from each source, union at most 40; internal result limit 50 fits its current contract), then filter and take three in the materials route. Do not call it with limit 3 then discard those three. No new ranker is required. Keep the 6,000-character snippet budget. Response keeps `text` and `truncated`; source fields identify document key/title, block key/title and type. Do not invent `questionNumber` for a project. Re-evaluate relevance cutoff with the larger mixed corpus; current 0.306 is not automatically transferable.

Sidebar keywords are authored metadata used for browsing filters/counts. Existing PostgreSQL lexical search operates on derived `Memory.content`; it is not this sidebar filter. Do not embed tags, add a tag search engine or change lexical ranking merely to display/filter them.

Pika changes stay narrow: optional search-token field stored through its existing secret store; Authorization header; allow remote **HTTPS** plus existing loopback URLs; validate the common snippet text/bounds and optional source metadata without the 1–8 restriction. Keep empty-endpoint parity, one-second lookup budget, total generation deadline, cancellation, warning fallback and direct Groq transport. Accepting the common text/truncated fields also lets the new client read the current local response; no API-version negotiation framework or native/audio changes.

## Read-only website

Flow: password sign-in → compact reading list → optional keyword selection in the left sidebar. A keyword belongs to the block. Other blocks in the same document are included only when they match an active selection.

- Left sidebar: **Untagged** and alphabetically sorted keyword checkboxes with block counts. Selecting multiple checkboxes includes blocks matching any selection. Applying an empty selection shows all blocks. A small filter input finds keywords in a long list.
- Main pane: compact entries show title, source document/type and keywords. Q&A entries show the primary answer and a visually quieter section for English follow-ups. Project entries show the section title and Markdown description. Existing document-type query filters still work.
- Keep the selected keyword/type in the URL query so refresh/back/bookmark preserve the view. Query values are filter words, never credentials. Counts reflect selected type and count blocks, not documents. **Clear filters** recovers from zero results.
- Fetch/filter server-side before pagination; use ordinary deterministic ordering and page offsets, 50 blocks/page. Keyword/type changes reset page to the beginning. Do not download the whole library just to filter it in the browser. Source JSON may be queried by a small repository method; no new topic tables, search engine or vector call for browsing.
- Freeze one reader DTO: `GET /api/library?type=all&keyword=backend&page=1` returns `{ items: [{ documentKey, documentTitle, type, blockKey, title, body, keywords }], keywords: [{ keyword, count }], untaggedCount, total, page, pageSize: 50 }`. `keyword` is optional; a separate `untagged=true` option is mutually exclusive with the legacy singular parameter. The reader sends repeated `keywords` parameters for checkbox selection and may combine them with `untagged=true`. With neither selection, all matching document types are shown. Validate type/page/filter bounds. Page rendering and read API reuse the same repository result; management `list/get` are not a substitute for this paginated block view.
- On narrow screens the sidebar becomes a **Keywords** drawer; the count of selected keywords stays visible. Do not require horizontal scrolling to read an answer. Keyboard focus, labelled controls and readable body text are required.
- Render Markdown safely with raw HTML disabled and dangerous link schemes blocked; use one small maintained renderer if needed instead of a homemade rich-text editor/parser. Source metadata/filter labels must be escaped too. No externally loaded document images/scripts; normal HTTPS links may open intentionally.
- Empty library explains that the agent/CLI uploads material. No-results view shows current filters and Clear filters. Read/network errors offer retry without hiding the current selection. No upload/edit/delete button or token exposed in browser state.

## Access and hosting

Keep exactly three access mechanisms, not a user/roles product:

| Access | Allowed |
| --- | --- |
| Password-created viewer session | Read pages and browsing/list/detail APIs only; no writes or paid embedding-search endpoint |
| Management bearer token in agent `.env` | List/get/upsert/remove/search |
| Search-only bearer token in Pika secret store | Search only; no library listing, source download or writes |

One configured viewer password with a minimal vetted cookie-session mechanism; HttpOnly/Secure/SameSite cookie, logout, expiry and bounded login-attempt limiting. Management/search tokens are distinct high-entropy secrets, compared safely. Browser cookies never authorize material writes; mutations accept bearer auth only. Validate same-origin login/logout actions. No accounts, registration, OAuth, password-reset emails, role editor, Redis/session database or per-token management UI.

All remote use is HTTPS; CLI/Pika reject a remote HTTP URL before sending a token (loopback HTTP is allowed). Keep PostgreSQL off the public network; one TLS reverse proxy forwards to Memora. Redact Authorization/Cookie/passwords and query/content/provider payloads from logs, including URL filter query strings and errors. Tokens never live in URL paths/query strings; the OpenAI key stays server-side. Website and API share one origin; no broad CORS configuration is needed.

The backend is existing Node/Fastify with ordinary PostgreSQL connections. Host the read-only page in the same service rather than introducing a separate hosted frontend/Worker and cross-origin authentication. This plan does not select a paid host/domain or publish real material. Deployment prerequisite: owner identifies the server/domain and approves the destination/credentials before actual publication.

## Delivery steps

Original implementing agent owns integration, review of delegated diffs, checks and final handoff. No broad concurrent writers; a single implementer is sufficient. If help is useful, frontend work may run against the frozen read contract while the backend owner completes it; authentication/deployment/Pika remain integrated by the original agent.

| Step | Inputs / write scope | Completion evidence |
| --- | --- | --- |
| 0. Freeze contract and isolate development | This plan; Memora branch + separate test DB/port; owner hosting choice deferred | Confirm source JSON, revision/error/read/search contracts, limits and secret names. No live data migration or service replacement |
| 1. Document/import/CLI owner | Prisma additive document schema, materials repository/services, HTTP management endpoints, existing embedding/search seams, CLI, focused tests/docs | Round-trip two types; keywords per block; unchanged-vector reuse; transaction rollback/isolation; concurrent/stale-write rejection; CLI auth/config/errors verified against real test Postgres with fake embeddings. Then run a small real-model mixed-corpus relevance/no-match check before Pika work |
| 2. Read-only UI + auth owner | Same-origin HTML/assets/read routes and minimal auth/session module; may overlap step 1 only after read DTO freeze with disjoint files | Password view and bearer boundaries enforced; keyword/type/page behavior, safe Markdown and empty/error/mobile states verified in browser using invented material |
| 3. Pika owner, after search/auth contract and mixed-corpus relevance check | Its endpoint/token settings, existing secret store, IPC/preload/types and continuation client/tests; no native/transport rewrite | Old local text/truncated response remains readable; hosted HTTPS+Bearer works against controlled HTTP tests; empty endpoint/fallback/cancellation/secrets unchanged |
| 4. Coordinator: real gate and deployment | Completed steps; chosen approved server/domain; explicit owner material/import window | Real mixed-corpus relevance/no-match/latency measured; backups and fresh-deployment migration/import verified; HTTPS/read/CLI/Pika smoke succeeds; owner voice acceptance separately stated |

Dependency order: Memora source/import/search contract first, website/read auth second (bounded parallel UI possible), Pika remote adapter third, deployment/cutover last. Do not route real Pika to a new API or replace the current eight-block database before independent checks and an idle update window.

## Acceptance and open decisions

- Imported Q&A/project documents use the same entity and per-block keywords; duplicate keys/invalid payloads are rejected before embeddings. Updating one document leaves others untouched; removed blocks disappear; retagging does not regenerate unchanged embeddings. Provider/DB failure before commit preserves old source/vectors. Tests must exercise two simultaneous different updates at one revision (at most one commits), same-payload stale-revision retry/no-op, response loss after commit, and embedding model/dimension/serialization mismatch.
- Filtering selects **blocks**, including matches across both types; untagged is reachable, counts/page resets/URL back navigation are correct. No-match search is not nearest-context fabrication. Source snippets always identify their actual document/section.
- CLI can list/get/create/update/remove/search using its explicit env file; unknown/missing token fails clearly, token is not echoed, content is returned only when requested. Browser sessions/search-only tokens cannot write; search-only token cannot enumerate the library. Unauthenticated requests see no content.
- Verify password/logout/expiry/rate-limit and Markdown/label injection boundaries; whole-source exposure, private payload/error logs and public database ports are failures. Use invented test content only.
- Run existing Memora build/lint/tests/evaluation against disposable Postgres plus focused source/auth/CLI/UI tests. No weakening existing assertions to accommodate removal of numeric limits. Pika gets relevant typechecks/lint/tests and settings/client regression checks; no native rebuild merely for an HTTP setting.
- Real gate uses a private mixed corpus, development queries to choose cutoff and distinct held-out queries with provenance expectations/unrelated cases. Measure at least 20 hosted lookups: retain the one-second Pika client budget and initial p95 <=500 ms target. Results, not a larger fake suite, determine GO; report any missed target before adding cache/local models/rerankers.
- Deploy first to a separate instance/database while the current local library remains available. Preserve the original source and database backup. Import existing prepared material through the agent contract and verify counts/source equivalence privately. Switch Pika endpoint/token only when ready; rollback is the old local endpoint or an empty field. No destructive in-place conversion or permanent dual-API/versioning project.
- Unresolved implementation choices: concrete small cookie/Markdown libraries after dependency review; chosen server/domain/TLS/backup location before deployment. They do not block this design review or require a new frontend framework. New paid-provider calls and upload destination must be coordinated at the execution stage; secrets are entered locally, never in chat.
- Scope exclusions: web editor/upload, automatic tagging, taxonomy service, PDF/Word ingestion inside Memora, background queues/retries, realtime indexing dashboard, multiuser/RBAC, source-image hosting, a second knowledge/vector engine and speculative compatibility frameworks.

## Review record

Independent read-only review by `review_memora_plan` returned revise for four correctness details, while judging the overall architecture proportionate. Coordinator independently verified the existing search's pre-return slice and vector schema, and incorporated the requested conditional-write/no-op semantics, embedding fingerprint, cutoff-before-final-top-three and post-commit disconnect semantics. All three usability clarifications were adopted: exact read DTO, source get/put round-trip, and separation of sidebar tags from SQL lexical search. No generic locks service, queue, second ranker or permissions product was added. On a second pass the reviewer confirmed **ready, no mandatory findings remain**. This confirms design readiness, not runtime accuracy/security/latency. Full disposition is in [materials-library-plan-review.md](materials-library-plan-review.md).

## Follow-up · prepared matches for Live (#5)

Proposed extension to the Materials service after the original review. [Micro Trainer Live](https://github.com/MicrowaveDev/micro-trainer/pull/26) needs zero to three distinct, ranked questions with usable answers. Each question can have multiple formulations. Three formulations of one question still occupy one result slot.

### P0 · filter before limiting

[Search today](../src/modules/materials/materials.service.ts) applies the semantic cutoff and takes three results across the entire materials corpus. The client can discard projects or unanswered questions only after that limit. First reproduce the loss with a fixture containing a project, an unanswered block and three eligible Q&A blocks. Compare unfiltered and eligible results at each boundary, including the SQL candidate limits.

If confirmed, extend the existing POST /v1/materials/search schema. Proposed opt-in request:

```json
{"query":"How do you monitor latency?","type":"questions_answers","answeredOnly":true}
```

- Preserve the original query-only request, response shape, search-only token, timeout and cutoff. No change to Interview mode or Pika. Reject unknown fields and require the Q&A type for answeredOnly. Roll out server support before a client enables these options. An older strict server rejects extra fields. Never retry a rejected question automatically.
- Apply eligibility to both semantic and keyword candidate pools before their limits, retaining corpus and index fingerprint isolation. Use normalized source metadata for eligibility. Exclude empty or whitespace-only bodies, trimmed bodies equal to the question, the case-insensitive body marker question-only and the normalized keyword question-only. Keep those entries available for browsing. If new index metadata is necessary, backfill it and check counts before enabling the option.
- Keep hybrid order among eligible hits, apply the semantic cutoff, deduplicate by (documentKey, blockKey), then take up to three. Never fill unused slots with below-cutoff results. Preserve the existing snippet fields and truncation flag. The viewer-authorized library supplies full answers. A valid empty list and an unavailable or uncalibrated search must remain distinct.
- Test legacy requests, mixed corpora including more ineligible rows than the candidate limit, duplicate block keys in different documents, answer edits, empty results, authorization and timeouts. Compare top-1, top-3, false suggestions and latency on held-out data before deployment. Rollback starts by returning clients to query-only requests.

### P1 · optional preferences and prepared styles

- Evaluate optional preferredTags only after explicit client permission to transmit selected tags. Keep them out of provider embedding inputs and logs. Normalize and bound them like existing keywords. Start with a tie-break among eligible candidates before the final three. Preserve general answers and test a strong generic hit against a weak tagged hit. Defer a configurable limit.
- Keep body as the required Simple answer. Plan optional senior and example fields on Q&A blocks only. Validate them as nonempty bounded Markdown when present. Keep the existing document size cap. Preserve missing fields on legacy reads. Update strict schemas, CLI, revision checks, import/export, storage, safe rendering and the viewer library together. Round-trip old and new fixtures. Keep indexing title plus body so style-only edits update the revision without re-embedding or duplicating matches.
- Coordinate with the Career Workspace exporter after the schema is supported. Preserve reviewed source text, label hypothetical examples and never publish personal fixtures. A legacy writer must not silently erase prepared fields. Verify read-modify-write compatibility before enabling writes.

### P2 · optional website search

Keep the existing read-only catalog and filters. A future explicit Search action may present the first match open and up to two collapsed, with one answer visible at a time. Show distinct empty and error states. Require a separate decision on viewer search permission, processing disclosure and request limits. Never expose a search or management token in browser code.
