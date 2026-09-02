# Memora

Memora is a long-term memory infrastructure project for AI agents. Phase 1 provides the
persistent memory storage layer that future phases will extend with intelligent memory
formation, retrieval, lifecycle management, consolidation and reflection.

## Current Phase

**Phase 1 — Persistent Memory Store**

This phase is only the persistent foundation: a REST API backed by PostgreSQL for
creating, reading, listing, updating, and deleting memories. It does not implement
embeddings, retrieval ranking, decay, consolidation, or any LLM-driven behavior.

## Architecture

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

Each layer has one job: routes parse HTTP and call the controller, the controller adapts
HTTP to the service, the service holds business logic, and the repository is the only
place that talks to Prisma. This keeps future phases (formation, retrieval, lifecycle,
consolidation) addable as new services without touching the API layer.

## Features

- Create, get, list, update (partial), and delete memories
- Three memory type classifications: `semantic`, `episodic`, `procedural`
- Pagination and filtering by memory type on list
- Request validation via Zod (shared between runtime validation and OpenAPI docs)
- Consistent JSON error format across validation, not-found, and server errors
- `/health` and `/health/db` endpoints
- Interactive OpenAPI docs at `/docs`

## Tech Stack

- **Fastify** — fast, low-overhead HTTP server with a first-class plugin/schema system
- **Prisma** — type-safe database access and migrations for PostgreSQL
- **Zod** — single source of truth for request validation, reused for both runtime
  checks and OpenAPI schema generation (via `fastify-type-provider-zod`)
- **PostgreSQL** — durable relational storage for memory records
- **Vitest** — fast test runner, used here for integration tests against a real database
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

## Database

Schema is defined in [prisma/schema.prisma](prisma/schema.prisma). Migrations live in
`prisma/migrations/` and are the source of truth for schema changes — the project does
not use `prisma db push`.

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

## Testing

```bash
pnpm test        # run once
pnpm test:watch  # watch mode
```

Tests are integration tests: they use Fastify's `inject()` against the real app wired to
a real PostgreSQL database (no mocked Prisma), and verify persistence directly against
the database. Point `DATABASE_URL` at a running Postgres (e.g. `docker compose up -d postgres`
then `pnpm prisma:deploy`) before running tests.

## Development

```bash
pnpm dev     # start with hot reload (tsx watch)
pnpm lint    # eslint
pnpm format  # prettier --write
pnpm build   # type-check and compile to dist/
```

## Future Roadmap

Phase 1 intentionally stops at persistence. Planned future phases:

```
Phase 2 — Automatic Memory Formation
Phase 3 — Semantic Retrieval
Phase 4 — Intelligent Ranking
Phase 5 — Memory Lifecycle
Phase 6 — Conflict Resolution + Consolidation
Phase 7 — Memory Graph + Reflection
Phase 8 — Agent Integration + Evaluation
```
