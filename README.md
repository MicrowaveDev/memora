# Memora

Memora is a long-term memory infrastructure project for AI agents. Phase 1 provides the
persistent memory storage layer that future phases will extend with intelligent memory
formation, retrieval, lifecycle management, consolidation and reflection.

## Current Phase

**Phase 2 — Intelligent Memory Formation**

Phase 2 introduces intelligent memory formation. Memora analyzes conversations using an
LLM, extracts potentially useful long-term memories, classifies them as semantic,
episodic or procedural, assigns importance and confidence scores, performs basic
deduplication, and optionally persists the resulting memories. Phase 1's persistent CRUD
API is unchanged and still works independently of the LLM integration.

## Architecture

**Phase 1 — persistence**

```
Client
  ↓
Fastify API
  ↓
Controller
  ↓
Memory Service
  ↓
Memory Repository
  ↓
Prisma
  ↓
PostgreSQL
```

**Phase 2 — memory formation** (built on top, does not bypass the service/repository)

```
Conversation
     ↓
Memory Extractor  (prompt + LLM Provider)
     ↓
Structured Candidate Memories  (Zod-validated)
     ↓
Deterministic Filtering
     ↓
Deduplication
     ↓
Memory Service
     ↓
PostgreSQL
```

Each layer has one job: routes parse HTTP and call the controller, the controller adapts
HTTP to the service, the service holds business logic, and the repository is the only
place that talks to Prisma. The memory formation pipeline is a separate module that
*calls* the existing Memory Service to persist — it never writes to Prisma directly, and
the LLM never writes to the database. The LLM only proposes candidates; the application
decides whether to store them. This keeps future phases (retrieval, lifecycle,
consolidation) addable as new services without touching the API layer.

## Features

**Phase 1 — persistence**
- Create, get, list, update (partial), and delete memories
- Three memory type classifications: `semantic`, `episodic`, `procedural`
- Pagination and filtering by memory type on list
- Request validation via Zod (shared between runtime validation and OpenAPI docs)
- Consistent JSON error format across validation, not-found, and server errors
- `/health` and `/health/db` endpoints
- Interactive OpenAPI docs at `/docs`

**Phase 2 — memory formation**
- `POST /api/v1/memory/extract` — analyze a conversation and return candidate memories
  without persisting them
- `POST /api/v1/memory/extract-and-save` — extract, deduplicate, and persist
- LLM provider abstraction (`LLMProvider`) so the app isn't tied to one vendor; one
  provider (`OpenAIProvider`) is implemented
- Structured, Zod-validated LLM output — malformed model output fails the request
  cleanly instead of being silently stored
- Deterministic, non-LLM filtering (e.g. minimum content length) and normalized-text
  deduplication against existing memories of the same type
- Clean `MEMORY_EXTRACTION_FAILED` error on any LLM failure (timeout, bad output, empty
  response) — no partially-created memories

## Tech Stack

- **Fastify** — fast, low-overhead HTTP server with a first-class plugin/schema system
- **Prisma 7** — type-safe database access and migrations for PostgreSQL, connected via
  the `@prisma/adapter-pg` driver adapter (Prisma 7 no longer ships a built-in query
  engine binary; the connection URL lives in `prisma.config.ts`, not the schema file)
- **Zod** — single source of truth for request validation, reused for both runtime
  checks and OpenAPI schema generation (via `fastify-type-provider-zod`); also validates
  raw LLM output before it's trusted as a candidate memory
- **PostgreSQL** — durable relational storage for memory records
- **Vitest** — fast test runner, used here for integration tests against a real database;
  LLM calls are tested against a deterministic `FakeLLMProvider`, never a real API
- **TypeScript (strict)** — catches boundary mistakes at compile time

## Setup

```bash
pnpm install
docker compose up --build
```

This starts PostgreSQL and the API together. The API container automatically applies
Prisma migrations (`prisma migrate deploy`) on startup, then listens on
`http://localhost:3000`.

To stop everything:

```bash
docker compose down
```

### Running locally without Docker

```bash
cp .env.example .env   # point DATABASE_URL at your own Postgres if needed
pnpm install
pnpm prisma:migrate    # applies migrations, creates the database schema
pnpm dev                # starts the API with hot reload
```

Set `LLM_API_KEY` in `.env` to use the `/api/v1/memory/extract*` endpoints (an OpenAI key,
used with the `LLM_MODEL` you configure, default `gpt-4o-mini`). Everything else —
including all of Phase 1 — works with no LLM configuration at all; the extraction
endpoints simply return a clean `MEMORY_EXTRACTION_FAILED` error until a key is set.

## Database

Schema is defined in [prisma/schema.prisma](prisma/schema.prisma). Migrations live in
`prisma/migrations/` and are the source of truth for schema changes — the project does
not use `prisma db push`.

The database connection URL is configured in [prisma.config.ts](prisma.config.ts)
(read from `DATABASE_URL`), not in `schema.prisma` — this is required as of Prisma 7.
The generated client lives at `src/generated/prisma` (gitignored, regenerated by
`pnpm prisma:generate`) and is re-exported through `src/prisma-client.ts` so the rest
of the app has one place to import `PrismaClient`/`Prisma` from.

```bash
pnpm prisma:migrate   # prisma migrate dev — create/apply a migration in development
pnpm prisma:deploy    # prisma migrate deploy — apply existing migrations (used in Docker)
pnpm prisma:generate  # regenerate the Prisma Client after schema changes
```

## API

Base path: `/api/v1/memories`. Interactive docs (Swagger UI): `http://localhost:3000/docs`.

**Create a memory**

```bash
curl -X POST http://localhost:3000/api/v1/memories \
  -H "Content-Type: application/json" \
  -d '{
    "memoryType": "semantic",
    "content": "User prefers PostgreSQL.",
    "importance": 0.8,
    "confidence": 0.95
  }'
```

**List memories**

```bash
curl "http://localhost:3000/api/v1/memories?limit=20&offset=0"
```

**Get a memory**

```bash
curl http://localhost:3000/api/v1/memories/<MEMORY_ID>
```

**Update a memory**

```bash
curl -X PATCH http://localhost:3000/api/v1/memories/<MEMORY_ID> \
  -H "Content-Type: application/json" \
  -d '{
    "importance": 0.95
  }'
```

**Delete a memory**

```bash
curl -X DELETE http://localhost:3000/api/v1/memories/<MEMORY_ID>
```

**Extract candidate memories from a conversation (preview, does not persist)**

```bash
curl -X POST http://localhost:3000/api/v1/memory/extract \
  -H "Content-Type: application/json" \
  -d '{
    "conversation": [
      { "role": "user", "content": "I prefer TypeScript for backend development." },
      { "role": "user", "content": "I also prefer PostgreSQL." }
    ]
  }'
```

**Extract and persist non-duplicate candidate memories**

```bash
curl -X POST http://localhost:3000/api/v1/memory/extract-and-save \
  -H "Content-Type: application/json" \
  -d '{
    "conversation": [
      { "role": "user", "content": "I prefer TypeScript for backend development." }
    ]
  }'
```

## Testing

```bash
pnpm test        # run once
pnpm test:watch  # watch mode
```

Tests are integration tests: they use Fastify's `inject()` against the real app wired to
a real PostgreSQL database (no mocked Prisma), and verify persistence directly against
the database. Point `DATABASE_URL` at a running Postgres (e.g. `docker compose up -d postgres`
then `pnpm prisma:deploy`) before running tests.

Memory formation tests never call a real LLM: `tests/memory-formation/fake-llm-provider.ts`
implements the same `LLMProvider` interface as `OpenAIProvider` with a swappable,
deterministic response function, injected into the app via `buildApp(env, { llmProvider })`.
This keeps the suite fast, free, and repeatable while still exercising the full
extraction → validation → filtering → deduplication → persistence pipeline for real.

## Development

```bash
pnpm dev     # start with hot reload (tsx watch)
pnpm lint    # eslint
pnpm format  # prettier --write
pnpm build   # type-check and compile to dist/
```

## Future Roadmap

Phase 2 intentionally stops at formation — it does not solve retrieval, ranking, or
memory evolution. Planned future phases:

```
Phase 3 — Semantic Retrieval
Phase 4 — Intelligent Ranking
Phase 5 — Memory Lifecycle
Phase 6 — Conflict Resolution + Consolidation
Phase 7 — Memory Graph + Reflection
Phase 8 — Agent Integration + Evaluation
```
