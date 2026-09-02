# Memora

Memora is a long-term memory infrastructure project for AI agents. Phase 1 provides the
persistent memory storage layer that future phases will extend with intelligent memory
formation, retrieval, lifecycle management, consolidation and reflection.

## Current Phase

**Phase 4 — Intelligent Memory Retrieval**

Phase 4 turns Phase 3's pure vector search into **hybrid retrieval with deterministic
reranking**. `POST /api/v1/memories/search` now retrieves candidates two ways in
parallel — pgvector semantic similarity *and* PostgreSQL full-text keyword search —
merges them, and ranks the result with a transparent weighted formula over five signals:
semantic relevance, keyword relevance, importance, confidence, and recency. No LLM and no
external reranking model is involved in ranking — it's plain, explainable application
logic. Phases 1–3's APIs are unchanged.

## The Three Questions

This is the core architectural idea behind Memora, worth stating explicitly:

| Concern | Question it answers | Uses |
| --- | --- | --- |
| **Memory Formation** (Phase 2) | *"What should we remember?"* | LLM, extraction, classification, importance, confidence |
| **Semantic Retrieval** (Phase 3) | *"Which memories are semantically related?"* | Embeddings, pgvector |
| **Intelligent Ranking** (Phase 4) | *"Which relevant memories should come first?"* | Semantic relevance, keyword relevance, importance, confidence, recency |

Each is a separate concern, owned by a separate part of the codebase, and none of them
call an LLM to do the others' job — formation never ranks, ranking never re-extracts or
re-judges what a memory means.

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

**Phase 3 — semantic retrieval** (reuses the Phase 1 repository; adds one new service)

```
Memory text (on accept)          Query (on search)
     ↓                                ↓
Embedding Provider              Embedding Provider
     ↓                                ↓
   vector                          query vector
     ↓                                ↓
PostgreSQL (pgvector column)  →  pgvector cosine similarity search
                                       ↓
                                 Top-K memories + similarity
```

**Phase 4 — hybrid retrieval + ranking** (retrieval and ranking are deliberately separate)

```
                          Query
                            ↓
                   ┌────────┴────────┐
                   ↓                 ↓
            Semantic Search    Keyword Search
          (pgvector, top-N)  (Postgres FTS, top-N)
                   ↓                 ↓
                   └────────┬────────┘
                             ↓
                  Merge candidates by id
                  (dedup; 0 for the signal a
                   candidate didn't match on)
                             ↓
                Normalize keyword scores (min-max
                 over this candidate set; semantic
                       is already ~0-1)
                             ↓
              For each candidate, compute features:
           semantic, keyword, importance, confidence,
                  recency — then weighted-sum them
                             ↓
          Sort: score desc, importance desc,
                createdAt desc, id asc
                             ↓
                     Top-K (+ minScore filter)
```

Each layer has one job: routes parse HTTP and call the controller, the controller adapts
HTTP to the service, the service holds business logic, and the repository is the only
place that talks to Prisma/SQL. The memory formation pipeline and `MemorySearchService`
both *call* the Memory Repository to retrieve or persist — neither the LLM nor the
embedding model ever writes to the database directly. **Retrieval and ranking are
separate steps, not one query**: `MemoryRepository` does exactly two SQL queries per
search (one semantic, one keyword — see "Avoiding N+1" below), returning full memory rows
so no per-candidate follow-up queries are needed; everything after that (merging,
normalizing, scoring, sorting) is plain, unit-tested TypeScript in
[ranking/](src/modules/memories/ranking/), which knows nothing about SQL. Search does not
depend on the LLM at all — it only needs the embedding provider and Postgres, so it keeps
working even if `LLM_API_KEY` is never configured. This keeps future phases (lifecycle,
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
- Accepted, non-duplicate memories are now embedded and their vector persisted alongside
  them, atomically with the create (embedding failure creates nothing)

**Phase 3 — semantic retrieval**
- `POST /api/v1/memories/search` — embed a natural-language query and return the most
  semantically similar memories via pgvector cosine similarity
- Embedding provider abstraction (`EmbeddingProvider`) mirroring the Phase 2 `LLMProvider`
  pattern; one real provider (`OpenAIEmbeddingProvider`) plus a deterministic
  `FakeEmbeddingProvider` for tests
- Optional `memoryType` filter and `minSimilarity` threshold on search
- Memories created via plain CRUD (`POST /api/v1/memories`) are never embedded
  automatically — only the formation pipeline embeds. Such memories, and any memory
  created before Phase 3, are safely skipped by search (`WHERE embedding IS NOT NULL`)
  rather than causing an error
- `pnpm memory:backfill` — a simple synchronous script that finds memories missing an
  embedding, generates one, and stores it (batches of 20, reports progress/failures,
  exits non-zero if any memory failed)
- Clean `EMBEDDING_GENERATION_FAILED` / `EMBEDDING_DIMENSION_MISMATCH` /
  `VECTOR_SEARCH_FAILED` errors — no raw provider or database internals leak to clients

**Phase 4 — hybrid retrieval + ranking**
- `POST /api/v1/memories/search` now runs semantic (pgvector) and keyword (PostgreSQL
  full-text) retrieval in parallel, merges the results by memory id, and reranks with a
  weighted, fully deterministic formula — no LLM, no external reranker
- Five ranking signals, each normalized to 0–1: semantic relevance, keyword relevance,
  importance, confidence, and recency (`recencyScore = exp(-ageInDays / decayDays)` — a
  ranking input only, not memory lifecycle/decay, which is Phase 5)
- Configurable, validated weights (`MEMORY_*_WEIGHT` env vars, must sum to ~1.0, checked
  at startup) and candidate pool size (`MEMORY_CANDIDATE_LIMIT`)
- `minScore` (Phase 4: filters the final blended score) alongside the existing
  `minSimilarity` (Phase 3: filters raw semantic similarity before ranking) — kept both
  for backward compatibility, documented as distinct
- Optional `includeScores` returns a full `scoreBreakdown` per result — every ranking
  decision is inspectable, not a black box
- Deterministic tie-breaking (score → importance → createdAt → id) for stable pagination
- Ranking logic (`rankMemories`, `calculateFinalScore`, candidate merging, normalization,
  recency) lives in plain TypeScript with its own unit tests, independent of the HTTP/DB
  layers — see [ranking/](src/modules/memories/ranking/)

## Tech Stack

- **Fastify** — fast, low-overhead HTTP server with a first-class plugin/schema system
- **Prisma 7** — type-safe database access and migrations for PostgreSQL, connected via
  the `@prisma/adapter-pg` driver adapter (Prisma 7 no longer ships a built-in query
  engine binary; the connection URL lives in `prisma.config.ts`, not the schema file)
- **Zod** — single source of truth for request validation, reused for both runtime
  checks and OpenAPI schema generation (via `fastify-type-provider-zod`); also validates
  raw LLM output before it's trusted as a candidate memory
- **PostgreSQL + pgvector + full-text search** — one database for memory records,
  embeddings, *and* keyword search. We didn't add a separate vector database or a search
  engine (Elasticsearch/OpenSearch/etc.): PostgreSQL already stores the application's
  memory records, pgvector adds vector similarity search, and built-in `tsvector`/`ts_rank`
  full-text search covers lexical/keyword search — one database, one less moving part to
  run and operate
- **Vitest** — fast test runner, used here for integration tests against a real database;
  LLM and embedding calls are tested against deterministic `FakeLLMProvider` /
  `FakeEmbeddingProvider` implementations, never a real API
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
used with the `LLM_MODEL` you configure, default `gpt-4o-mini`). Set `EMBEDDING_API_KEY`
to use `/api/v1/memory/extract-and-save` (it embeds accepted memories) and
`/api/v1/memories/search` (it embeds the query) — an OpenAI key, used with
`EMBEDDING_MODEL` (default `text-embedding-3-small`). Everything else — including all of
Phase 1 — works with no LLM or embedding configuration at all; those endpoints simply
return a clean error (`MEMORY_EXTRACTION_FAILED` / `EMBEDDING_GENERATION_FAILED`) until a
key is set.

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

### Vectors and pgvector

The `memories` table has an `embedding vector(1536)` column, added by the
`add_pgvector_embedding` migration (which also runs `CREATE EXTENSION IF NOT EXISTS
vector`, so a fresh `pgvector/pgvector:pg16` database needs no separate setup step).
1536 is the native output size of `text-embedding-3-small`, the model this project
standardizes on (`EMBEDDING_MODEL` / `EMBEDDING_DIMENSIONS` in `.env`) — every stored
embedding and every query embedding must have exactly this many dimensions, which the
app validates before writing or searching. **Changing `EMBEDDING_DIMENSIONS` means
switching models, and requires a new migration to alter the column's width** — it isn't
just a config toggle.

Prisma has no native type for `vector`, so the column is declared as
`Unsupported("vector(1536)")` in `schema.prisma`. That makes it invisible to Prisma
Client's normal query builder (no `select`/`create` support for it), so all embedding
reads and writes go through hand-written, parameterized raw SQL in
[memory.repository.ts](src/modules/memories/memory.repository.ts) — never through string
concatenation.

**No vector index yet, on purpose.** At resume/MVP dataset sizes, an exact sequential
scan over `embedding <=> query` is fast and always exactly correct. An approximate index
(pgvector supports `ivfflat` and `hnsw`) only pays off once a sequential scan is actually
slow — roughly tens of thousands of rows and up — and adds tuning (list/probe counts,
`ef_construction`) and a recall/speed trade-off that isn't worth taking on prematurely.
When the table grows enough for this to matter, add:
```sql
CREATE INDEX ON memories USING hnsw (embedding vector_cosine_ops);
```

### Full-text keyword search

Keyword retrieval (Phase 4) uses PostgreSQL's built-in full-text search —
`to_tsvector('english', content) @@ plainto_tsquery('english', $query)`, ranked with
`ts_rank(...)` — over `memory.content` only (not metadata; kept deliberately simple).
Unlike the pgvector index above, the `add_fulltext_search_index` migration **does** add a
`GIN` index on the same `to_tsvector(...)` expression immediately, because — unlike an
approximate vector index — a GIN full-text index is exact (no recall trade-off to weigh),
so there's no reason to defer it.

### Ranking configuration

Hybrid search ranking is controlled by `.env` (see `.env.example`): five
`MEMORY_*_WEIGHT` values (must sum to ~1.0, or the app refuses to start — see
`src/config/env.ts`), `MEMORY_CANDIDATE_LIMIT` (how many candidates each retrieval
strategy pulls before merging/ranking — default 20, comfortably larger than the typical
requested `limit` so ranking has real signal to work with), and
`MEMORY_RECENCY_DECAY_DAYS` (default 30 — how quickly the recency signal fades).

### Avoiding N+1

A search does exactly **two** SQL queries, regardless of how many candidates come back:
one for semantic candidates, one for keyword candidates — each already returning full
memory rows (id, content, importance, confidence, metadata, timestamps, plus that
query's own score), not just ids. There's no third step that loops over candidate ids
fetching each memory individually; merging, normalizing, and ranking all happen against
the rows already in hand, in [candidate-merge.ts](src/modules/memories/ranking/candidate-merge.ts)
and [memory-ranker.ts](src/modules/memories/ranking/memory-ranker.ts).

### Backfilling embeddings

Memories created before Phase 3, or through the plain `POST /api/v1/memories` endpoint
(which never embeds — see Features above), have no embedding and are invisible to search.
Fill them in with:

```bash
pnpm memory:backfill
```

This is a single synchronous script ([scripts/backfill-embeddings.ts](scripts/backfill-embeddings.ts))
— no queues, no workers. It lists every memory with `embedding IS NULL`, embeds their
content in batches of 20 (one API call per batch), and writes each embedding back
immediately, so re-running it is always safe and only ever processes what's still
missing. It logs per-memory progress/failures and exits non-zero if anything failed.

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

**Hybrid search over stored memories**

```bash
curl -X POST http://localhost:3000/api/v1/memories/search \
  -H "Content-Type: application/json" \
  -d '{
    "query": "What programming language does the user prefer for backend work?",
    "limit": 5
  }'
```

If you previously stored *"The user prefers TypeScript for backend development."* via
`/memory/extract-and-save`, this query retrieves it even though it shares almost no
words with the memory's text — see "Why Hybrid Retrieval?" below. A query that instead
uses the exact term (e.g. `"query": "TypeScript"`) leans on the keyword signal instead.
Add `"memoryType"` to filter by type, `"minSimilarity"` (0–1) to pre-filter on raw
semantic similarity, or `"minScore"` (0–1) to filter on the final blended score:

```bash
curl -X POST http://localhost:3000/api/v1/memories/search \
  -H "Content-Type: application/json" \
  -d '{ "query": "database preferences", "memoryType": "semantic", "minScore": 0.5 }'
```

Add `"includeScores": true` to see exactly why each memory ranked where it did:

```bash
curl -X POST http://localhost:3000/api/v1/memories/search \
  -H "Content-Type: application/json" \
  -d '{ "query": "backend language", "includeScores": true }'
```

```json
{
  "query": "backend language",
  "memories": [
    {
      "id": "...",
      "memoryType": "semantic",
      "content": "The user prefers TypeScript for backend development.",
      "importance": 0.9,
      "confidence": 0.98,
      "similarity": 0.43,
      "score": 0.55,
      "scoreBreakdown": {
        "semantic": 0.43,
        "keyword": 0,
        "importance": 0.9,
        "confidence": 0.98,
        "recency": 1.0
      },
      "createdAt": "...",
      "updatedAt": "..."
    }
  ]
}
```

## Why Hybrid Retrieval?

Vector similarity alone has a real weakness: exact terminology. If a memory says *"The
user prefers TypeScript for backend development"* and the query is just *"TypeScript"*,
a keyword match is more precise and more confident than a semantic approximation. But
pure keyword search has the opposite weakness — it asks *"do these words match?"*, not
*"do these texts mean the same thing?"*, so a paraphrased query with no shared words
(*"What programming language does the user prefer for backend work?"*) would miss the
memory entirely. Neither signal alone is enough:

```text
Vector similarity:
"What programming language does the user prefer?"  →  semantic similarity

Keyword search:
"TypeScript"  →  exact lexical signal
```

So Phase 4 runs both and combines them, along with three more signals that have nothing
to do with the query's wording at all:

| Retrieval / signal | What it captures |
| --- | --- |
| Keyword search | Exact/lexical terminology |
| Semantic search | Meaning similarity |
| Importance | Memory significance (from Phase 2) |
| Confidence | Reliability of the memory (from Phase 2) |
| Recency | Temporal relevance — newer memories rank slightly higher, all else equal |
| Hybrid ranking | All of the above, combined |

An embedding model converts text into a vector (a list of numbers) such that texts with
similar *meaning* end up as nearby vectors — that's what makes "semantic similarity"
computable at all. Cosine similarity is how pgvector measures that closeness: higher
similarity means a more semantically related memory. None of this changed from Phase 3;
what Phase 4 changes is that this is now one signal among five, not the only one.

### End-to-end flow

```text
User query
    ↓
"What backend language does the user prefer?"
    ↓
Embedding                              (query → vector)
    ↓
Semantic candidates (pgvector)  +  Keyword candidates (PostgreSQL FTS)
    ↓
Merge candidates by id (dedup; 0 for whichever signal a candidate didn't match on)
    ↓
Calculate per-candidate features: semantic, keyword, importance, confidence, recency
    ↓
Weighted score = Σ (weight × normalized signal)
    ↓
Sort (score → importance → createdAt → id), apply minScore
    ↓
Top-K memories (+ optional scoreBreakdown)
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

Memory formation and search tests never call a real LLM or embedding API:
`tests/memory-formation/fake-llm-provider.ts` implements `LLMProvider`, and
`src/modules/embeddings/fake-embedding.provider.ts` implements `EmbeddingProvider`, both
injected via `buildApp(env, { llmProvider, embeddingProvider })`. `FakeEmbeddingProvider`
isn't just a random vector generator — it hashes each word into one of N buckets (the
classic "hashing trick"), so texts sharing vocabulary end up with genuinely higher cosine
similarity than unrelated ones. That's what lets tests assert real ranking behavior (e.g.
a TypeScript-related memory outranking a hiking memory for a backend query) without a
real model. This keeps the suite fast, free, and repeatable while still exercising the
full extraction → validation → filtering → deduplication → embedding → persistence →
search pipeline for real, against a real pgvector database.

The ranking logic itself ([ranking/](src/modules/memories/ranking/)) additionally has
plain unit tests with no HTTP layer, no database, and no fakes at all — `rankMemories`
and `calculateFinalScore` are pure functions, tested directly against hand-constructed
candidates and known weights (including the exact worked example from this README's
scoring formula), plus deterministic tie-breaking and min-max normalization edge cases
(empty input, all-equal scores). This is deliberate: the ranking formula being pure and
independently testable is what makes it possible to state, with certainty, "given these
inputs, this is the score" — not something you can claim about an LLM reranker.

## Development

```bash
pnpm dev     # start with hot reload (tsx watch)
pnpm lint    # eslint
pnpm format  # prettier --write
pnpm build   # type-check and compile to dist/
```

## Future Roadmap

Phase 4 intentionally stops at ranking already-stored memories — it doesn't decide when a
memory should stop mattering. The recency *signal* here (a ranking input) is deliberately
not memory lifecycle *decay* (removing, archiving, or discounting a memory over time) —
that's Phase 5. Phase 4 also still returns raw ranked memories, not an LLM-generated
answer (that's agent integration/RAG, out of scope until Phase 8). Planned future phases:

```
Phase 5 — Memory Lifecycle
Phase 6 — Conflict Resolution + Consolidation
Phase 7 — Memory Graph + Reflection
Phase 8 — Agent Integration + Evaluation
```
