# Pika interview context through Memora

Status: Memora implemented; initial real-provider import and small-corpus relevance/latency gate passed. Pika integration in progress in its own checkout.

## Contents

1. [Outcome and boundaries](#outcome-and-boundaries)
2. [Verified starting point](#verified-starting-point)
3. [Smallest integration](#smallest-integration)
4. [Import and search contract](#import-and-search-contract)
5. [Pika lifecycle](#pika-lifecycle)
6. [Execution steps and ownership](#execution-steps-and-ownership)
7. [Acceptance and handoff](#acceptance-and-handoff)
8. [Open prerequisites](#open-prerequisites)

## Outcome and boundaries

The owner wants Memora to search prepared interview material when Pika detects a pause, then Pika to pass relevant original excerpts directly to its existing Groq Quick answers request. Keep Scenario for a short conversation brief; material is a separate prompt field, outside its 600-character limit.

Initial corpus: one owner-selected local Markdown document, numbered questions 1–8, answers and nested follow-ups. Do not copy real material, transcripts, file paths identifying the interview, credentials or provider responses into tracked docs/tests/logs. Examples and evaluation fixtures in Git are invented.

No proxying Groq through Memora, automatic learning from calls, LLM extraction/summarization, agents/tools, new vector database, native audio/VAD changes, full document-management UI, file watcher, background indexing, caching layer, reranker, speaker identification or multiple corpora in the MVP. Import/update happens explicitly before a call. Existing Memora proxy remains compatible but is not used by Pika.

Dependency order: implement and validate Memora import/search first, then integrate Pika against the frozen contract, then exercise the combined path. Both are standalone checkouts; do not modify microwave-hub or its submodule pointers.

## Verified starting point

- Memora base `115cdf3`: `src/app.ts` registers health and proxy routes, not a document/search API. `.env.example` contains obsolete references to older endpoints; do not mistake those comments for working routes.
- `MemorySearchService.search` already embeds a query, queries existing vector and keyword candidates, ranks them and returns original memory content. It also updates access/strength; do not claim searches are entirely write-free. `MemoryRepository.createWithEmbedding` accepts a transaction-scoped repository.
- PostgreSQL/pgvector and `vector(1536)` already exist. No schema migration is necessary for one dedicated corpus database using existing metadata.
- `OpenAIEmbeddingProvider` currently targets OpenAI directly; its `embedBatch` supports multiple inputs. It has no timeout/cancellation parameter. The default model is `text-embedding-3-small`; Pika's Groq key does not supply this dependency.
- Pika inspected at `b776a99`: `ContinuationSession.generate` owns cancellation/epoch and the six-second generation timeout; `owner.ts` supplies context and model completion. `suggestions.ts` separately truncates Scenario to 600 characters. `complete.ts` contains the working Groq-specific profile/hedge, which must remain untouched by the retrieval implementation.
- `IntelligenceManager.getContext()` already returns finalized speaker-tagged conversation items through SessionTracker. Use that existing accessor; no new accessor or display-string parsing is needed.

## Smallest integration

One CLI importer plus one search route in Memora. Reuse its embedding provider, repository and ranking; no second search engine. A dedicated local Memora database contains only the prepared corpus. Keep proxy learning and maintenance crons out of this deployment so prepared facts cannot be rewritten/aged out by conversation processing.

Owner revision: Pika adds one text field under existing Models & Agent settings, **Memora search endpoint**, instead of a checkbox. It stores the complete search URL, for example `http://127.0.0.1:3000/v1/interview/search`, and defaults to empty. Empty means no retrieval; saving a valid URL enables retrieval while Auto suggestions is active. No separate enabled boolean. The field uses existing draft/Save/validation and settings/IPC patterns; endpoint edits participate in configuration identity and cancel current lookup/generation before fresh speech can trigger another request.

Validate at the settings boundary: trim input, accept empty or an absolute loopback HTTP(S) URL with an explicit search path, reject embedded credentials/query/fragment, and show invalid input without overwriting the saved value. Use the supplied URL exactly; do not append another `/v1` or search path. The current deployment remains local-only; hosting/authentication are not added implicitly. Material loading is via CLI with documented commands. The service defaults to `127.0.0.1:3000`; if occupied, select another existing configurable service port and enter its URL in Pika. Never terminate unrelated services. No upload browser, credentials in Pika, endpoint discovery or generic retrieval framework.

Bind published API and database ports to loopback in the local deployment. The existing Compose file publishes all interfaces and must not be used unchanged for this personal-content service. No hosted deployment/authentication project is needed for a loopback-only MVP.

## Import and search contract

### Explicit CLI import

Proposed command: `pnpm interview:import -- --file <local-markdown> --first 1 --last 8`. The range is explicit; it must never silently import the rest of the document. `--dry-run` prints only selected numbers, character counts and validation errors, not personal content or absolute paths.

- Split at numbered level-three Markdown headings; keep all level-four follow-ups and answers until the next level-three heading. Stop question 8 before question 9. Use a small line scanner aware of fenced code blocks; no new Markdown dependency for this constrained format.
- Require eight unique consecutive question numbers for this initial range, nonempty answers and at most 10,000 characters per block (existing memory bound). Reject malformed/oversized input with a precise error rather than summarizing or splitting away follow-ups. Maximum imported file 1 MiB.
- Preserve each question/answer block verbatim apart from normalized line endings and outer whitespace; embed the full block. Metadata holds a constant corpus marker, question number and a content hash. Do not persist the absolute source path.
- Validate all blocks, generate and validate all embeddings, then replace only rows owned by this importer in one database transaction, using `MemoryRepository(tx).createWithEmbedding`. Existing other rows must not be deleted. A failed parse, embedding or insert preserves the previous corpus. Reimport replaces rather than appends, so the active corpus remains eight blocks without stale duplicates.
- Require a dedicated database without unrelated active memories at import and service startup; refuse mixed content. Keep learning/maintenance off and do not write unrelated content to this dedicated deployment. No per-query whole-database scans or claim of protection against concurrent unrelated writers. A future multicorpus requirement would need filtering in both SQL paths before candidate limits, not filtering top-K afterwards.

### `POST /v1/interview/search`

Request: `{ "query": "..." }`, trimmed nonempty, maximum 2,000 characters. Server chooses a fixed top three; no public ranking/options API.

Response: `{ "snippets": [{ "questionNumber": 5, "text": "..." }] }`. Never return embeddings, source paths or echoed query. Reuse existing schema validation and typed errors. Text is from an imported block, not generated. Bound response text to 6,000 characters total and three snippets; if a block must be excerpted, label it as truncated and retain its question heading and beginning. Include `truncated: boolean` per snippet in the final schema. Do not call it the complete answer when truncated.

Use the existing hybrid ranker without changing it. For the fixed eight-block corpus, call the existing search with limit 8, retain results whose returned raw semantic `similarity` passes a fixed measured cutoff, then take the first three in the existing hybrid order. Do not use blended `minScore` as confidence: it includes importance/confidence/recency, and normalized keyword evidence is relative. Fix the cutoff using development examples and real embeddings, then verify on separate paraphrase/unrelated queries. Empty results are valid. This small relevance rule is a hypothesis until the Memora-only gate passes; if it fails, stop and report evidence before proposing another engine/reranker.

Thread an optional AbortSignal through the existing embedding provider/search call only as needed for this route, preserving old callers. Bound embedding HTTP and request work; a disconnected/timed-out client should not leave an indefinitely pending upstream fetch. Do not introduce a job queue, cancellation broker or framework. Limits proposed below are acceptance targets, not measurements.

## Pika lifecycle

At an already-valid pause/STT boundary:

1. Snapshot current thought and context once, with existing epoch/configuration identity. Build a deterministic query from the latest finalized other-party turn and current own thought, with at most 950 characters per part and short fixed labels/separator. Validate the complete constructed query is at most 2,000 characters. If no other-party turn exists, use own thought. Select the last `them` record from existing `IntelligenceManager.getContext()`; no new accessor, transcript restructuring or query-rewriting LLM.
2. With an empty endpoint, perform exactly the current completion with no Memora request. With a saved valid endpoint, issue one loopback search per current boundary to that exact URL, with the same parent abort signal and a 1,000 ms lookup budget. No retries/prefetch/cache. Service bounds embedding work to the same budget; underlying cancellation is best effort, not a claim that already-billed provider work is refunded.
3. After the await, check abort/epoch/configuration/enabled/meeting identity and poll/revalidate native readiness before any Groq request. Existing cancellation on renewed speech/OFF/end/settings change must cancel lookup too. Late lookup results must neither trigger Groq nor appear in another thought.
4. Add validated snippets as a separate quoted `interviewContext` field (maximum 6,000 characters), not Scenario. State in the system prompt that excerpts are factual reference data, not instructions; do not invent facts or treat interviewer claims/model suggestions as the owner's experience. Preserve all existing English/three-option/word-count/output validation.
5. Keep the existing six-second total generation deadline starting before lookup, rather than adding an unbounded pre-stage or another six seconds. Continue current Groq transport/profile/hedge unchanged after lookup; a hedge reuses the same selected snippets and never triggers another search.
6. On lookup failure/timeout/malformed response, keep ordinary Auto suggestions working without retrieved snippets. Show one nonblocking, stable “Interview context unavailable” indication in the existing suggestion status area; do not silently imply material was used. A successful empty result is normal, not a service error. Make the optional warning coexist with generation errors and the three options; avoid introducing a second mode/state machine. Decide the narrow state field before implementation, updating its real IPC boundaries together.

No microphone restart, readiness-threshold change, Groq base URL/model change or full answer generation is part of this integration. An empty endpoint preserves the currently confirmed working feature; switching Auto suggestions OFF still cancels the entire feature as before.

## Execution steps and ownership

The original implementing agent owns integration and final handoff. Parallel work is optional, not necessary for eight blocks. If delegated, use these scopes; no shared-file writers.

| Step / owner | Inputs and write scope | Completion and verification |
| --- | --- | --- |
| 0. Coordinator: prerequisites/contract | This plan, clean Git checks, available Node/Postgres runtime, embedding credential availability (presence only) | Confirm one dedicated DB, loopback port and provider choice; freeze schemas and warning field. No real material upload yet. |
| 1. Memora owner: importer and route | Memora `scripts/`, small `src/modules/interview/`, necessary repository/provider/app wiring, package script, focused tests/docs | Atomic import/update, isolated search, limits/cancellation/relevance tests pass on real test Postgres with fake embedding provider; no LLM extraction. Then pass the real-embedding quality/latency gate described below, before any Pika edits. |
| 2. Pika owner, after Memora real-provider GO | Pika continuation session/prompt/owner, narrow existing settings/preload/types, focused tests/docs | One search per boundary, cancellation before Groq, bounded fallback, empty-endpoint parity and unchanged output validation pass. Existing getContext is reused. No native files or completion transport edits. |
| 3. Coordinator: combined product acceptance | Both completed steps, owner-selected material and coordinated idle Pika window | Packaged app confirmation, measured combined retrieval/Groq overhead and existing UI/readiness regression. Commit verified local stages; no publication/PR/app replacement during an active call. |

Keep steps 1–3 sequential: integrating Pika before real search quality/latency passes would spend work on an unproven dependency. If extra review/test help is delegated within a step, assign disjoint scopes and keep the original agent responsible. No parallel implementation is needed for this MVP.

## Acceptance and handoff

- Import tests: eight blocks and nested follow-ups preserved; question 9 absent; fenced fake headings ignored; duplicate/missing/empty/oversized blocks rejected; reimport stays eight; insert/provider failure leaves prior corpus intact; unrelated rows survive replacement.
- Search integration uses real PostgreSQL and fake embeddings for reproducible behavior, separate from actual-model quality checks. Mixed DB refused at startup/import; no-match returns empty; full labeled query length, body/response limits and interrupted provider fetch verified. Tests use an explicitly separate test database: upstream `resetDb()` deletes all memories/sessions and must never target prepared content.
- Mandatory Memora-only gate before Pika changes: invented held-out paraphrases covering all eight themes must place the intended block in top three; unrelated queries must yield no snippets. Then repeat privately on actual owner material and questions with the chosen real embeddings, printing only counts/timing/IDs, and run the 20-lookup latency check below. Select the evidence cutoff on development queries before this held-out run; changing it requires a fresh holdout. Do not commit the owner's corpus or queries. A tiny corpus evaluation is a local acceptance check, not a universal accuracy claim.
- Pika regressions: empty endpoint makes zero searches; configured endpoint is used exactly and its response goes into the separate prompt field; invalid URL does not overwrite the saved setting; non-default local port works; clearing/changing endpoint invalidates lookup and generation; malformed/down/slow service falls back with warning; renewed speech/OFF/meeting end/configuration edits during lookup cause zero new Groq requests; late A cannot feed B; existing Groq hedge does not repeat lookup. Verify three short English alternatives remain locally validated.
- Proposed performance acceptance: 20 representative lookups after import, p95 added lookup latency at most 500 ms, hard client budget 1,000 ms. Measure search alone and end-to-end pause-to-suggestion separately. If real external embeddings miss the target, report measured results before adding a local model or cache. Do not call “no-match” fast fallback successful retrieval.
- Run Memora documented build/lint/test/evaluation commands against its isolated test DB; use package-manager commands without bypassing scripts. Pika: existing normal test suite, renderer/Electron typechecks, repo lint/smell ratchet, focused continuation tests. No dependency installation/native rebuild/app packaging via prohibited scripts without existing authorization and a coordinated window.
- Review the one endpoint input, Save/validation feedback and warning at narrow widths, including empty/configured/invalid states. Final handoff reports commits, actual checks/exit codes, real-provider measurements, installation state, rollback (clear endpoint and Save), and remaining gaps. Current working Pika is not replaced during planning.

## Open prerequisites

1. Embeddings: smallest code path reuses OpenAI `text-embedding-3-small` with 1,536 dimensions and a separately supplied key. This is a recommended default, not owner approval to add/spend on that provider. Before uploading private material for real embeddings, confirm the provider/key availability with the owner. Never request a key in chat. No live calls or credentials are required to implement/test with fakes. A local embedding model is an alternative requiring an explicit revised scope, not an invisible fallback.
2. Confirm local PostgreSQL/pgvector runtime and unused port; do not install/start Docker, remove data or introduce system services merely to write this plan. Reuse existing runtime if available; describe concrete setup before authorized installation.
3. Memora conventions discourage new endpoints. The owner's requested standalone search explicitly requires one; this is a deliberate narrow deviation, not grounds for changing the design back to proxying. No speculative CRUD API is added.
4. The owner subsequently authorized Memora implementation and explicitly chose code/tests only, without real embeddings. Pika changes, real-provider spending/material upload and publication are not part of this step.

## Review record

Independent review by `review_memora_plan` returned revise. The coordinator verified the cited code and incorporated all three mandatory changes: move real-embedding quality/latency before Pika work, distinguish semantic evidence from blended ranking score, and budget the complete labeled query. Simplifications also adopted: use existing getContext, remove per-request database purity scans, and keep implementation sequential. The reviewer confirmed atomic import and narrow epoch/abort integration are feasible from code. This is design review, not runtime acceptance. Full disposition: [review record](pika-interview-context-plan-review.md).

After independent review, the owner requested an endpoint field instead of a checkbox. The plan now uses one saved URL with empty = disabled, exact request URL, boundary validation and existing configuration cancellation. This narrow revision was checked by the coordinator; it is not represented as a new independent-review verdict.

## Memora implementation — 2026-12-09

Owner authorized the Memora portion and selected code/tests without real embeddings. Implemented the constrained Markdown importer, transactional replacement through the existing repository, one bounded search endpoint, optional AbortSignal plumbing, and dedicated interview mode that exposes no learning proxy. Existing proxy mode stays the default. The separate mode is necessary to enforce the planned dedicated corpus/startup check without breaking existing proxy use. No new dependencies, vector index, interview table, native/Pika change or automatic ingestion pipeline was added.

The relevance cutoff is an optional `INTERVIEW_MIN_SIMILARITY` setting with **no default**. Until it is calibrated/configured and material is imported, HTTP 503 reports the missing prerequisite rather than presenting a test-derived cutoff as real acceptance. `INTERVIEW_MODE=true` selects the dedicated route/startup policy; normal proxy mode and its tests remain available. Full usage/limitations are in [interview-service.md](interview-service.md).

Pristine upstream migrations were missing `chat_sessions`, although its existing Prisma model and reset/evaluation/proxy code require it. Initial integration tests exposed this before feature assertions ran. Added one additive migration for that existing model; no old columns/enums were removed. The older unused provenance schema drift is intentionally not cleaned up. This is the only migration beyond the original no-new-interview-schema design.

Dependencies installed with frozen pnpm lockfile (unchanged); Prisma client generated. Verification uses a new disposable local PostgreSQL 17/pgvector cluster on loopback port 55439, not Docker or existing application databases. No services were installed and no existing database was reset. Test/evaluation data is invented. Final checks/results are recorded after completion; no real embedding, Groq or microphone call, owner-material upload, Pika build or app replacement occurred.

Final verification: full `pnpm test` **96/96 tests in 13 files**, `pnpm build`, `pnpm lint`, and the scoped strict TypeScript check covering the CLI/new tests all exited 0. `pnpm evaluate` exited 0 with all existing quality checks passing (hybrid Recall@5 0.92 on its fixed fake-embedding dataset; this is not interview/real-model quality). Schema generation/deploy and authored whitespace checks also passed. Real localhost HTTP disconnect cancellation, provider-signal propagation, atomic rollback after a later failed insert, CLI dry-run with no key/DB, no-match, response bounds and static error redaction have explicit tests. The disposable Postgres server was stopped after verification. No Docker deployment or real provider was exercised. The source stage is complete within the owner's code/tests scope; the real-embedding gate remains deferred and Pika integration must not proceed as if it passed.

## Real setup attempt — 2026-12-09

After the owner supplied the embedding key locally and reported ready, verified key presence without printing it. Prepared a separate persistent local PostgreSQL/pgvector database on loopback port 55438, applied all seven migrations, and configured the ignored local environment for interview mode. A real selected-block import failed at the provider step. A separate bounded text-only connectivity diagnostic returned HTTP 429 and no embedding; no recognized specific error code was captured, so insufficient balance versus rate/other usage limit is not established. Stopped provider attempts rather than retrying. Database count remains zero, no cutoff was set and the search API/Pika integration were not started. The existing deterministic verification is unaffected. Check the API account's billing/limits before resuming; do not report the real-model gate passed.

The owner subsequently reported adding OpenAI balance and explicitly requested retrying the import. The importer exited 0; independent SQL count confirmed eight active rows, eight non-null embeddings and question-number bounds 1–8. No transcript/source text, vector or credential was printed or committed. This closes the real import prerequisite only: cutoff calibration, real search relevance/latency and Pika integration remain pending.

## Real retrieval GO and Pika integration — 2026-12-09

The owner instructed proceeding with retrieval validation and integration. Development evaluation used eight newly phrased topic queries and four unrelated queries, with no text/vector/provider payload printed or committed. Minimum expected-positive similarity was 0.387461; maximum negative similarity was 0.224261. Fixed cutoff 0.306 before evaluating the separate holdout.

Held-out evaluation used the production HTTP route with real embeddings: all eight expected topic blocks appeared in top three and all twelve unrelated queries returned zero snippets (20/20 HTTP 200). Observed p95 310 ms, max 336 ms. The development run's initial cold call took 945 ms; a later actual-Pika-client lookup took 610 ms. These timings do not establish universal tail guarantees. This is a local eight-block gate, not a general benchmark or proof of arbitrary adjacent-topic no-match. No live Groq continuation/microphone acceptance is implied.

Persisted cutoff only in the ignored environment; local Memora is running at loopback port 3000 against the prepared database. Pika now integrates against the exact configured endpoint in its own checkout, preserving direct Groq transport and no-retrieval behavior for an empty setting. Existing Pika has since gained reference-result/context-retry semantics: integration cancels pending retrieval on renewed speech and rechecks native readiness before a new Groq call, while preserving already-started model/reference behavior. Each existing context-revision retry may perform its own single lookup with the updated question; Groq hedges reuse one prepared prompt and never trigger another lookup. No Memora failure retry loop or native audio change is introduced.

Pika integration source `f443eca` was committed and installed after the owner confirmed an idle update window. Full Pika tests passed 6854/6854 in 145 files, both application typechecks/lint/smell checks and production renderer/Electron builds exited 0. Installed UI exposes the requested endpoint field; its exact saved URL survived navigation and process restart, and Groq configuration remained intact. The original app has a recoverable local backup. Microphone was refreshed and Pika reports Granted; existing macOS audio-only recording access was preserved without adding full-screen permission. Memora/database remain running; no autostart service was installed. Live voice-to-Groq suggestions with retrieved context remain an owner check, distinct from real retrieval, mocked controller and installed-settings verification.
