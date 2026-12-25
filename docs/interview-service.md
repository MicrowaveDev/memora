# Prepared interview material service

This mode exposes `POST /v1/interview/search` plus health checks. It does not expose the learning `/v1/chat/completions` proxy. Pika still calls Groq directly. No LLM extraction or additional vector database is involved.

## Current acceptance boundary

Code and deterministic tests are implemented. After an initial HTTP 429 and the owner's billing update, the real import succeeded: eight active question blocks (1–8), each with an embedding. A real-provider development run selected cutoff 0.306; a separate 20-request HTTP check passed all eight topic matches and twelve unrelated no-match cases, with p95 310 ms and maximum 336 ms. This small corpus check is not a universal accuracy or latency guarantee. Pika integration is being implemented separately.

Search returns HTTP 503 `INTERVIEW_NOT_CONFIGURED` while the corpus or `INTERVIEW_MIN_SIMILARITY` is missing. Blank cutoff is unset, not zero. Do not copy a threshold from tests: fake embeddings do not predict real semantic similarities. Calibrate and verify with the actual embedding model before using this for an interview.

## Setup and explicit import

Requires Node 20.19+ or 22.12+, pnpm 10.14, PostgreSQL with pgvector, and the repository's existing dependencies. Install with `pnpm install --frozen-lockfile`, then `pnpm prisma:generate`. Copy `.env.example` to ignored `.env` and set:

```dotenv
DATABASE_URL=postgresql://<local-user>@127.0.0.1:<port>/<dedicated-database>
HOST=127.0.0.1
PORT=3000
INTERVIEW_MODE=true
EMBEDDING_MODEL=text-embedding-3-small
EMBEDDING_DIMENSIONS=1536
INTERVIEW_MIN_SIMILARITY=
```

Set `EMBEDDING_API_KEY` privately only when real calls are authorized. Do not paste it in chat or commit it. The Groq STT/chat key does not replace this key. `LLM_API_KEY` is unused by this mode.

Use a **dedicated database**, not an existing proxy-memory database. Startup/import refuse unrelated active content or a different imported embedding-model name. A model change needs a separate freshly prepared database; never silently mix vectors from different models. Keep learning and maintenance crons out of this deployment.

```sh
pnpm prisma:deploy
pnpm interview:import -- --file /path/to/material.md --first 1 --last 8 --dry-run
# The following command uploads the eight blocks to the configured embedding provider.
# Run only after authorizing that provider and setting its key:
pnpm interview:import -- --file /path/to/material.md --first 1 --last 8
```

Import accepts exactly numbered `### 1.` through `### 8.` questions, preserving `####` follow-ups and answers. It ignores headings inside code fences and excludes question 9 onward. Maximum file 1 MiB; maximum block 10,000 characters. There is no automatic summarization. Dry-run prints only block numbers/counts. Successful import replaces only importer-owned rows atomically; parse/provider/insert failure leaves the prior corpus intact. Archived unrelated records are preserved; unrelated active records prevent import.

After import/calibration, use `pnpm build` then `pnpm start`. Restart after the first import if the service was started empty; startup captures whether a corpus is available. Perform subsequent updates outside active interviews, then restart. No watcher or background reindex is needed.

The upstream migration history lacked the table for its already-existing `ChatSession` Prisma model. An additive migration now creates `chat_sessions`; older provenance columns/enums are preserved. No new interview-specific tables or vector indexes are added.

For Docker, use a separate Compose project/volume (for example `-p memora-interview`), set `INTERVIEW_MODE=true`, and use the database/container tools for import before starting the API. Published API/Postgres ports now bind `127.0.0.1`; Compose sets `HOST=0.0.0.0` **inside** the API container so the loopback host mapping works. Adjust `PORT`/`POSTGRES_PORT` if occupied. Docker deployment has not been exercised by the local native-Postgres test run.

## Search contract

```http
POST http://127.0.0.1:3000/v1/interview/search
Content-Type: application/json

{"query":"Interviewer: What was challenging? My thought: handling a stalled task"}
```

```json
{"snippets":[{"questionNumber":5,"text":"Original question and answer excerpt","truncated":false}]}
```

The query is trimmed and limited to 2,000 characters, including labels. Extra request fields are rejected. At most three snippets of 2,000 characters each are returned; `truncated` marks an excerpt rather than a complete answer. No query echo, vectors or source paths are returned.

Existing hybrid search ranks all eight blocks; only candidates meeting the configured semantic similarity cutoff are included. Empty `snippets` is valid. This cutoff is evidence gating, not a calibrated probability. Search still updates existing access/strength counters; it never learns new facts or rewrites content. The server has a one-second deadline and aborts the embedding fetch on timeout/client disconnect; this does not refund work already accepted by an external provider. Pika's planned client also has its own one-second budget.

HTTP 400/413 indicates invalid/oversized input, 503 indicates missing configuration/corpus, 504 indicates the deadline, 502 indicates embedding failure. Responses and interview-mode logs do not include provider bodies, SQL parameters or query text.

## Verification

Use a completely separate disposable test database. `tests/setup.ts` and the existing evaluation runner delete memories/sessions; **never point these at prepared material**.

```sh
DATABASE_URL=<disposable-test-db> pnpm prisma:deploy
DATABASE_URL=<disposable-test-db> pnpm test
DATABASE_URL=<disposable-test-db> pnpm evaluate
pnpm build
pnpm lint
```

Tests use invented Markdown and deterministic embeddings (plus intercepted fetch for transport tests), not real OpenAI/Groq calls. The separate real-provider development/holdout check above passed the proposed local gate (p95 <=500 ms, one-second request budget). A later one-off lookup through Pika's actual client took 610 ms, illustrating tail/network variation; it stayed within the one-second budget. Recheck quality/cutoff and latency if the model or corpus changes.
