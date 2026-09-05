# Memora

Memora is a long-term memory infrastructure project for AI agents. Phase 1 provides the
persistent memory storage layer that future phases will extend with intelligent memory
formation, retrieval, lifecycle management, consolidation and reflection.

## Current Phase

**Phase 7 — Memory Graph & Reflection**

Phase 6 gave memories pairwise relationships; Phase 7 treats those relationships as a
graph and adds a new kind of memory: one the system derives itself. `GET
/api/v1/memories/:id/graph` runs a bounded breadth-first traversal over
`MemoryRelationship` — still plain PostgreSQL, no graph database — to answer "what's
connected to this memory, out to N hops?", while the simpler `GET
/api/v1/memories/:id/related` answers "what's directly connected?" via one-hop
relationship edges (not semantic search). `POST /api/v1/memories/reflect` asks the
existing LLM to find a higher-level pattern across a bounded set of memories (either
given explicitly, or gathered by expanding the graph around one seed memory) and,
conservatively, either produces a new memory or explicitly declines. Every memory now
carries an `origin`: `USER_STATED` (everything from Phases 1–6, and the default) or
`LLM_DERIVED` (a Phase 7 reflection) — a reflection is never disguised as a fact the user
actually said, its provenance is recorded as `DERIVED_FROM` relationships back to its
evidence, and it can never be used as evidence for another reflection (no recursive
inference chains). Phases 1–6's APIs are unchanged.

## The Six Questions

This is the core architectural idea behind Memora, worth stating explicitly:

| Concern | Question it answers | Uses |
| --- | --- | --- |
| **Memory Formation** (Phase 2) | *"What should we remember?"* | LLM, extraction, classification, importance, confidence |
| **Semantic Retrieval** (Phase 3) | *"Which memories are semantically related?"* | Embeddings, pgvector |
| **Intelligent Ranking** (Phase 4) | *"Which relevant memories should come first?"* | Semantic relevance, keyword relevance, importance, confidence, recency |
| **Memory Lifecycle** (Phase 5) | *"How should memories evolve over time?"* | Access history, reinforcement, temporal decay, archive policy |
| **Conflict Resolution** (Phase 6) | *"How do memories interact with each other?"* | LLM classification, relationship types, confidence threshold, consolidation |
| **Memory Graph & Reflection** (Phase 7) | *"What's connected to this memory, and what pattern do those connections suggest?"* | Bounded BFS over MemoryRelationship, LLM pattern-finding, origin provenance |

Each is a separate concern, owned by a separate part of the codebase, and none of them
call an LLM to do the others' job — formation never ranks, ranking never re-extracts or
re-judges what a memory means, lifecycle never re-decides what a memory means (it only
decides whether a memory stays in the active pool), conflict resolution never re-ranks or
re-decays — it only decides how two memories relate to each other — and the graph never
invents a relationship or a memory; it only traverses what conflict resolution,
consolidation, and reflection already created.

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

**Phase 5 — lifecycle** (a sibling to ranking, not a step inside it)

```
                Query
                  ↓
          Hybrid Retrieval
                  ↓
             Top-K
                  ↓
          Record Access          (accessCount += 1, lastAccessedAt = now)
                  ↓
            Reinforce            (strength = min(maxStrength, strength + amount))
                  ↓
             Memories            (returned to the client)


pnpm memory:lifecycle (manual, no scheduler)
                  ↓
          Active Memories
                  ↓
      Effective Strength         (strength × exp(-ageInDays / decayDays), computed
                  ↓                only now — never written back to the row)
           Archive Policy        (weak AND old AND unimportant → archive)
                  ↓
              Archived           (status flips; row is never deleted)
```

**Phase 6 — conflict resolution + consolidation** (reuses Phase 3's retrieval, Phase 2's
LLM Provider interface — no new abstractions)

```
New memory created (extract-and-save, or POST /memories/:id/resolve-conflicts)
                  ↓
     Find similar ACTIVE memories        (MemoryRepository.findSimilarMemories,
                  ↓                       small candidate limit, e.g. 5)
        Candidates found?  ──no──→  done, nothing to compare against
                  ↓ yes
    Conflict Analyzer  (prompt + existing LLM Provider)
                  ↓
  Structured relationships  (Zod-validated: SUPERSEDES | REFINES | COEXISTS)
                  ↓
     Confidence threshold, direction check, hallucinated-id check
                  ↓
        Accepted?  ──no──→  discarded, new memory is still persisted either way
                  ↓ yes
   Transaction: create MemoryRelationship  (+ flip target to SUPERSEDED,
                                             only for SUPERSEDES)


POST /memories/consolidate  { memoryIds: [...] }
                  ↓
   Fetch + validate memories        (all exist, all ACTIVE)
                  ↓
   Consolidation LLM call           (same LLM Provider, different prompt)
                  ↓
   Generate embedding for the result   (before any transaction begins)
                  ↓
   Transaction: create consolidated memory
              + CONSOLIDATES relationship to each source
              + archive each source              (never deleted, never superseded)
```

Conflict analysis failure never blocks memory creation — a new memory is persisted
whether or not its relationships could be determined (contrast with embedding
generation, which *does* block persistence, since search would silently never find that
memory otherwise). Consolidation is the opposite: the LLM call and the embedding both
have to succeed *before* the transaction starts, so a failure at either step leaves the
source memories completely untouched — no half-consolidated state is possible.

**Phase 7 — memory graph + reflection** (PostgreSQL only — no graph database; reuses
Phase 2's LLM Provider, Phase 3's embedding provider, and Phase 6's `MemoryRelationship`)

```
GET /memories/:id/graph?depth=2&maxNodes=50
                  ↓
   Fetch root memory                (included regardless of its own status)
                  ↓
   ┌─────────────────────────────────────────────────────────┐
   │ Bounded BFS, one level (frontier) at a time:             │
   │   batch-fetch relationships touching the whole frontier  │
   │   batch-fetch candidate neighbor memories                │
   │   keep only ACTIVE ones, sorted, capped at maxNodes      │
   │   repeat until depth reached, maxNodes reached, or        │
   │   the frontier runs out                                  │
   └─────────────────────────────────────────────────────────┘
                  ↓
   nodes = every memory visited; relationships = every edge
   whose both endpoints ended up in `nodes`


GET /memories/:id/related?limit=10
                  ↓
   One-hop MemoryRelationship lookup (not semantic search) → ACTIVE neighbors only


POST /memories/reflect  { memoryIds: [...] }  or  { memoryIds: [seedId], includeGraph: true }
                  ↓
   includeGraph? ──yes──→ bounded graph traversal from seedId → keep ACTIVE + USER_STATED nodes
                  ↓ no                                                    ↓
   Load + validate memories  (exist, ACTIVE, USER_STATED — never a prior reflection)
                  ↓
   Reflection Analyzer  (prompt + existing LLM Provider) → {reflection: {...}} or {reflection: null}
                  ↓
   reflection: null?  ──yes──→  200, nothing persisted — "no pattern" beats an invented one
                  ↓ no
   Verify evidenceMemoryIds ⊆ supplied memories
                  ↓
   Generate embedding for the reflection content   (before any transaction begins)
                  ↓
   Transaction: create memory (origin=LLM_DERIVED, status=ACTIVE)
              + DERIVED_FROM relationship to each cited evidence memory
              (source memories are never modified — unlike consolidation, nothing is archived)
```

The graph is not a new data structure — it's `MemoryRelationship`, the same table Phase 6
writes to, read back with an application-layer traversal instead of a fixed one-hop query.
A relationship is stored with a fixed direction (source = newer/derived, target = older/
source — see schema.prisma), but graph traversal treats every edge as navigable both
ways: starting from B and finding "A SUPERSEDES B" still reaches A. The stored direction
is preserved in the response either way, so a caller can always tell which end is which.
Reflection failure modes mirror consolidation's: the LLM call and the embedding both have
to succeed before the transaction starts, so a failure at either step leaves every source
memory completely untouched. Unlike consolidation, though, source memories are never
archived or modified at all — a reflection is additive, not a replacement.

Each layer has one job: routes parse HTTP and call the controller, the controller adapts
HTTP to the service, the service holds business logic, and the repository is the only
place that talks to Prisma/SQL. The memory formation pipeline, `MemorySearchService`, and
`LifecycleService` all *call* the Memory Repository to retrieve or persist — neither the
LLM nor the embedding model nor the lifecycle policy ever writes to the database
directly. **Retrieval and ranking are separate steps, not one query**: `MemoryRepository`
does exactly two SQL queries per search (one semantic, one keyword — see "Avoiding N+1"
below), returning full memory rows so no per-candidate follow-up queries are needed;
everything after that (merging, normalizing, scoring, sorting) is plain, unit-tested
TypeScript in [ranking/](src/modules/memories/ranking/), which knows nothing about SQL.
Lifecycle policy (reinforcement math, decay, the archive decision) lives the same way in
[lifecycle/](src/modules/memories/lifecycle/) — pure functions the repository/service
layer calls, never SQL doing the deciding. Search does not depend on the LLM at all — it
only needs the embedding provider and Postgres, so it keeps working even if `LLM_API_KEY`
is never configured. Conflict resolution and consolidation ([conflicts/](src/modules/conflicts/),
[consolidation/](src/modules/consolidation/)) followed the same pattern when Phase 6
added them: new services that call the existing Memory Repository and the existing
`LLMProvider` interface (memory formation's — not a second, conflict-specific one),
without touching the API layer that came before them. Phase 7's graph
([graph/](src/modules/graph/)) and reflection ([reflection/](src/modules/reflection/))
modules follow the exact same rule — `GraphRepository` adds exactly one new query
(batch-fetch relationships for a set of ids), everything else is the existing
`MemoryRepository`, the existing `LLMProvider`, and the existing `EmbeddingProvider`.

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

**Phase 5 — memory lifecycle**
- Every memory tracks `accessCount`, `lastAccessedAt`, `strength`, and `status`
  (`active`/`archived`) — exposed on every memory response
- Being returned by hybrid search reinforces a memory (`strength` increases, capped at
  `MEMORY_MAX_STRENGTH`) — a memory matched by both semantic *and* keyword retrieval still
  counts as exactly one access, never two
- Retrieval-only reinforcement: strength never influences hybrid ranking itself (see "Why
  strength isn't a ranking signal" below) — it's a lifecycle signal, not a relevance one
- Temporal decay is *computed*, never stored: `effectiveStrength = strength ×
  exp(-ageInDays / MEMORY_DECAY_DAYS)`, evaluated fresh each time lifecycle maintenance
  runs — which is what makes running it repeatedly safe (see Idempotency below)
- A configurable, deterministic archive policy (age + weakness + an importance-based
  protection override) — `pnpm memory:lifecycle` applies it in batches, no scheduler
- Archived memories are excluded from search and from the default memory list (never
  deleted) — `GET /api/v1/memories?status=archived` to inspect them,
  `POST /api/v1/memories/:id/restore` to bring one back
- `POST /api/v1/memories/:id/archive` for manual control, independent of the automatic
  policy
- `GET /api/v1/memories/lifecycle/stats` for a quick active/archived/never-accessed
  overview
- Lifecycle policy (`reinforceMemory`, `calculateEffectiveStrength`, `shouldArchive`,
  `calculateMemoryAgeDays`) is pure, unit-tested TypeScript — see
  [lifecycle/](src/modules/memories/lifecycle/)

**Phase 6 — conflict resolution & consolidation**
- New memories are automatically checked against similar ACTIVE memories (Phase 3
  retrieval, reused) for `SUPERSEDES`/`REFINES`/`COEXISTS` relationships, classified by
  the existing `LLMProvider` — no new LLM abstraction
- A confidence threshold (`MEMORY_CONFLICT_CONFIDENCE_THRESHOLD`), a direction check
  (only a genuinely newer memory can supersede an older one), and a hallucinated-id check
  all gate what the LLM proposes before anything is persisted — the LLM never writes to
  the database directly
- New `SUPERSEDED` memory status — distinct from `ARCHIVED` (see Database below);
  superseded memories are excluded from search and candidate retrieval, same as archived
- Conflict analysis failure never blocks memory creation — the new memory is persisted
  either way (contrast with embedding failure, which does block persistence)
- `GET /api/v1/memories/:id/relationships` — list a memory's incoming and outgoing
  relationships
- `POST /api/v1/memories/:id/resolve-conflicts` — manually (re-)run conflict analysis for
  an existing memory
- `POST /api/v1/memories/consolidate` — merge an explicit set of active memories into one
  via the LLM; sources are archived (never deleted) with `CONSOLIDATES` relationships
  recording provenance; the LLM call and the new embedding both must succeed before any
  database write happens, so a failure leaves the sources completely untouched
- Self-relationships and duplicate (source, target, type) relationships are rejected —
  both at the application level and via a database `CHECK`/unique constraint backstop

**Phase 7 — memory graph & reflection**
- `GET /api/v1/memories/:id/graph?depth&maxNodes` — bounded BFS over `MemoryRelationship`
  (still plain PostgreSQL, no graph database), traversing both incoming and outgoing edges,
  excluding ARCHIVED/SUPERSEDED memories, immune to cycles, and batched per BFS level
  (not one query per node) — hard caps `depth<=5`, `maxNodes<=200`
- `GET /api/v1/memories/:id/related?limit` — direct one-hop neighbors via explicit
  `MemoryRelationship` edges; unlike search, this never touches embeddings
- New `origin` field on every memory: `USER_STATED` (default; every Phase 1-6 memory) or
  `LLM_DERIVED` (a reflection) — not settable via the create/update APIs, so a caller can
  never mint a fact that looks user-stated but isn't
- `POST /api/v1/memories/reflect` — derive one higher-level, LLM-generated pattern from a
  bounded set of `ACTIVE`, `USER_STATED` memories (2-20, explicit, or expanded from one
  seed memory's bounded graph neighborhood via `includeGraph`); conservative by design —
  the model may decline (`{"reflection": null}`) rather than invent a pattern
- Every reflection records `DERIVED_FROM` relationships back to the exact evidence memory
  ids the model cited (validated as a subset of the supplied memories, never trusted
  blindly) — provenance is queryable the same way any other relationship is
- Recursive reflection is rejected outright: a memory with `origin: LLM_DERIVED` can never
  be supplied (or graph-expanded into) as reflection evidence
- Reflection failure (LLM error, or embedding failure after a successful LLM call) leaves
  every source memory untouched — no partial reflection is ever persisted
- Search exposes `origin` on every result, and applies a small (5%) score multiplier to
  `LLM_DERIVED` results so a `USER_STATED` memory wins a near-tie without a reflection
  that's genuinely more relevant ever being buried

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
Phase 1, and all of lifecycle (Phase 5) — works with no LLM or embedding configuration at
all; the extraction/search endpoints simply return a clean error
(`MEMORY_EXTRACTION_FAILED` / `EMBEDDING_GENERATION_FAILED`) until a key is set.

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

### Memory lifecycle

The `add_memory_lifecycle` migration adds `access_count` (int, default 0),
`last_accessed_at` (nullable timestamptz), `strength` (float, default 1.0), and `status`
(`MemoryStatus` enum: `ACTIVE`/`ARCHIVED`, default `ACTIVE`), plus an index on `status`
since both search and the default list filter on it. Unlike `embedding`, these are all
ordinary Prisma-typed columns — no `Unsupported(...)`, no raw SQL needed to read or write
them through the normal Prisma Client. Existing rows got these defaults automatically
from the column `DEFAULT` clauses; nothing was backfilled by hand, and no data was
touched or lost.

**`importance` ≠ `confidence` ≠ `strength`.** These are three separate signals that are
easy to conflate:

| Field | Set by | Answers |
| --- | --- | --- |
| `importance` | The memory formation LLM, at creation (Phase 2) | *How significant is this, intrinsically?* |
| `confidence` | The memory formation LLM, at creation (Phase 2) | *How certain are we this is true?* |
| `strength` | Actual retrieval, over time (Phase 5) | *How actively has this been used?* |

A memory can be high-importance-low-strength (a critical preference stated once, never
retrieved since) or low-importance-high-strength (a minor detail that keeps coming up).
Neither importance nor confidence ever changes after creation; `strength` is the only one
of the three that evolves.

**Why strength isn't a ranking signal.** It would be tempting to add `strength` as a
sixth weighted signal in Phase 4's hybrid ranking — but retrieval *causes* reinforcement,
so using strength to influence what gets retrieved next would create a feedback loop
(frequently retrieved → stronger → ranked higher → retrieved more often → stronger...)
that has nothing to do with actual relevance to the query. So in Phase 5, strength
controls lifecycle (whether a memory stays active) and nothing else; Phase 4's ranking
signals (semantic, keyword, importance, confidence, recency) are unchanged.

**Idempotency, by construction.** `pnpm memory:lifecycle` never writes a decayed
`strength` value back to a row — `effectiveStrength` is computed fresh, in memory, every
time maintenance runs, from `strength` (only ever changed by real reinforcement) and
`lastAccessedAt`/`createdAt` (only changed by real access or memory creation). Running
maintenance twice in a row with no time passing and no new retrievals therefore
recomputes the exact same `effectiveStrength` both times and makes the exact same archive
decisions — there's no accumulated-decay bug to have, because nothing about decay is ever
persisted. The only write maintenance makes is `status = ARCHIVED` for memories that
cross the threshold, which is itself naturally idempotent (already-archived memories
aren't in the active pool to re-evaluate).

Run it manually:

```bash
pnpm memory:lifecycle
```

```text
Memory lifecycle maintenance

Processed: 100
Reinforced: 0
Archived: 4
Skipped: 96

Lifecycle maintenance complete.
```

("Reinforced" is always 0 here — maintenance only decays/archives; reinforcement happens
exclusively through actual retrieval, a separate code path, shown above in Architecture.)

Configure the policy via `.env` (see `.env.example`): `MEMORY_REINFORCEMENT_AMOUNT` /
`MEMORY_MAX_STRENGTH` control reinforcement; `MEMORY_DECAY_DAYS` controls how fast
effective strength fades; `MEMORY_ARCHIVE_AFTER_DAYS` /
`MEMORY_ARCHIVE_STRENGTH_THRESHOLD` gate the archive decision on age and weakness
together (both must hold); `MEMORY_IMPORTANCE_PROTECTION_THRESHOLD` is a hard override —
a memory at or above it is never auto-archived, regardless of age or strength;
`MEMORY_LIFECYCLE_BATCH_SIZE` controls how many archive decisions are written per batch.

### Memory relationships

The `add_memory_relationships` migration adds a `SUPERSEDED` value to the `MemoryStatus`
enum and a new `memory_relationships` table (`MemoryRelationship` model): `sourceMemoryId`
(always the newer/current memory), `targetMemoryId` (the related older memory),
`relationshipType` (`SUPERSEDES`/`REFINES`/`COEXISTS`/`CONSOLIDATES`), `confidence`, and
`reason` (the LLM's justification, kept for auditability). A unique constraint on
`(sourceMemoryId, targetMemoryId, relationshipType)` makes creating the same relationship
twice a no-op rather than a duplicate row, and a hand-added `CHECK` constraint
(`source_memory_id != target_memory_id`) backstops the application-level self-relationship
check at the database level. Both foreign keys cascade on delete.

**`SUPERSEDED` vs. `ARCHIVED`** — both remove a memory from search and the default list,
but for opposite reasons:

| Status | Why it happened | Still true? |
| --- | --- | --- |
| `ARCHIVED` | Lifecycle: old, weak, and unimportant (Phase 5), or manual archive | Not necessarily false, just no longer actively useful |
| `SUPERSEDED` | Another memory explicitly replaced it (Phase 6, `SUPERSEDES`) | No — contradicted by newer information |

Both are reversible via `POST /api/v1/memories/:id/restore` and both are inspectable via
`GET /api/v1/memories?status=archived` / `?status=superseded` — neither ever deletes a row.
`CONSOLIDATES` relationships always point from a newly created consolidated memory to its
sources, which are archived (not superseded) — consolidation isn't a conflict, it's a
deliberate merge.

### Memory graph, origin, and reflection

The `add_memory_origin_and_derived_from` migration adds a `MemoryOrigin` enum
(`USER_STATED`/`LLM_DERIVED`) and an `origin` column on `memories` (default
`USER_STATED`, so every pre-Phase-7 row — and every plain `POST /memories` row going
forward — is unaffected), plus a `DERIVED_FROM` value on the existing
`MemoryRelationshipType` enum. No new table: the "memory graph" is just
`MemoryRelationship`, read back with an application-layer bounded BFS
([graph/](src/modules/graph/)) instead of a fixed one-hop query — see Architecture above
for why a graph database was never necessary here.

**`USER_STATED` vs. `LLM_DERIVED`** — this is a provenance distinction, not a lifecycle
one (a reflection can still be archived, superseded, or searched like any other memory):

| Origin | Set by | Meaning |
| --- | --- | --- |
| `USER_STATED` | Default; every Phase 1-6 memory | The user (or a conversation) actually said this |
| `LLM_DERIVED` | Only the reflection flow (`POST /memories/reflect`) | The system inferred this pattern from other memories |

`origin` is never accepted as input on `POST /memories` or `PATCH /memories/:id` — the
only code path that can produce `LLM_DERIVED` is `ReflectionRepository.persistReflection`,
so this invariant can't be bypassed through the public API. A reflection's provenance is
exactly its `DERIVED_FROM` relationships (source = the reflection, target = each evidence
memory it cites) — queryable through the same `GET /api/v1/memories/:id/relationships`
(Phase 6) or `GET /api/v1/memories/:id/graph` (Phase 7) endpoints used for every other
relationship type, not a separate provenance table. **Reflections are not authoritative
facts**: they're conservative, evidence-linked *hypotheses* about a pattern — hence the
small ranking penalty in search (see Features above) and the hard rule that a reflection
can never be cited as evidence for another reflection (checked directly against `origin`,
not inferred).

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

**List memories** (active by default)

```bash
curl "http://localhost:3000/api/v1/memories?limit=20&offset=0"
curl "http://localhost:3000/api/v1/memories?status=archived"   # inspect archived ones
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

**Archive / restore a memory (manual lifecycle control)**

```bash
curl -X POST http://localhost:3000/api/v1/memories/<MEMORY_ID>/archive
curl -X POST http://localhost:3000/api/v1/memories/<MEMORY_ID>/restore
```

**Lifecycle statistics**

```bash
curl http://localhost:3000/api/v1/memories/lifecycle/stats
```

```json
{ "active": 42, "archived": 8, "neverAccessed": 10, "averageAccessCount": 3.4 }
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
      "accessCount": 4,
      "lastAccessedAt": "...",
      "strength": 1.2,
      "status": "active",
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

Note: `accessCount`/`strength`/`lastAccessedAt` in a search response reflect the memory's
state *as read*, before this search's own reinforcement is applied — the increment lands
in the database as part of this same request, but showing up next time you fetch that
memory rather than in this response. This avoids a second round-trip just to reflect a
side effect back into its own response.

**List a memory's relationships**

```bash
curl http://localhost:3000/api/v1/memories/<MEMORY_ID>/relationships
```

```json
{
  "relationships": [
    {
      "memoryId": "<OTHER_MEMORY_ID>",
      "direction": "incoming",
      "type": "supersedes",
      "confidence": 0.92,
      "reason": "The user explicitly stated their location changed.",
      "createdAt": "..."
    }
  ]
}
```

`direction: "incoming"` means the *other* memory points at this one (e.g. it supersedes
this one); `"outgoing"` means this memory points at the other.

**Manually (re-)run conflict analysis for an existing memory**

```bash
curl -X POST http://localhost:3000/api/v1/memories/<MEMORY_ID>/resolve-conflicts
```

```json
{ "relationshipsCreated": 1 }
```

This is normally automatic (every memory created via `/memory/extract-and-save` triggers
it), but is exposed directly for memories created before conflict analysis existed, or to
re-check a memory against memories added since.

**Consolidate several memories into one**

```bash
curl -X POST http://localhost:3000/api/v1/memories/consolidate \
  -H "Content-Type: application/json" \
  -d '{ "memoryIds": ["<ID_1>", "<ID_2>"] }'
```

```json
{
  "memory": { "id": "<NEW_ID>", "content": "...", "status": "active", "...": "..." },
  "consolidatedFrom": ["<ID_1>", "<ID_2>"]
}
```

All ids must exist and be `active`; the response's `memory` is a brand-new record, and
`<ID_1>`/`<ID_2>` are now `archived` (never deleted) with `CONSOLIDATES` relationships to
the new memory recording the merge.

**Explore a memory's graph neighborhood (bounded BFS)**

```bash
curl "http://localhost:3000/api/v1/memories/<MEMORY_ID>/graph?depth=2&maxNodes=50"
```

```json
{
  "rootMemoryId": "<MEMORY_ID>",
  "depth": 2,
  "nodes": [
    { "id": "...", "memoryType": "semantic", "content": "...", "importance": 0.8, "confidence": 0.95, "status": "active", "origin": "user_stated" }
  ],
  "relationships": [
    { "id": "...", "sourceMemoryId": "...", "targetMemoryId": "...", "relationshipType": "refines", "confidence": 0.91, "reason": "..." }
  ]
}
```

`depth` (default 2, max 5) and `maxNodes` (default 50, max 200) are hard caps — traversal
is always bounded, never a full-graph walk. The root memory is always included regardless
of its own status; every other node must be `active`, or it's excluded and never expanded
further. A relationship is stored with one fixed direction (see Database above) but is
traversed in both directions, so starting from either end of an edge finds the other.

**Directly related memories (one hop, no semantic search)**

```bash
curl "http://localhost:3000/api/v1/memories/<MEMORY_ID>/related?limit=10"
```

```json
{
  "memoryId": "<MEMORY_ID>",
  "relatedMemories": [
    {
      "memory": { "id": "...", "content": "...", "memoryType": "semantic" },
      "relationship": { "type": "refines", "confidence": 0.91, "reason": "..." }
    }
  ]
}
```

Unlike `/graph`, this never traverses beyond one hop and never touches embeddings — it's
a direct read of `MemoryRelationship` rows connected to this memory, active neighbors only.

**Derive a reflection from a bounded set of memories**

```bash
curl -X POST http://localhost:3000/api/v1/memories/reflect \
  -H "Content-Type: application/json" \
  -d '{
    "memoryIds": ["<ID_1>", "<ID_2>", "<ID_3>"]
  }'
```

```json
{
  "memory": {
    "id": "<REFLECTION_ID>",
    "memoryType": "semantic",
    "origin": "llm_derived",
    "content": "The user prefers TypeScript-based backend development and is currently working with Fastify and PostgreSQL.",
    "importance": 0.78,
    "confidence": 0.86,
    "status": "active",
    "...": "..."
  },
  "evidence": [
    { "id": "<ID_1>", "content": "I prefer TypeScript for backend development." },
    { "id": "<ID_2>", "content": "I am building services using Fastify." },
    { "id": "<ID_3>", "content": "I moved my backend from MongoDB to PostgreSQL." }
  ]
}
```

All supplied ids (2-20, no duplicates) must exist, be `active`, and be `user_stated` — a
reflection can never be built from another reflection. `evidence` lists exactly the
memories the model actually cited to support its claim (validated as a subset of what was
supplied — an id the model didn't actually receive is rejected, not trusted), which is
also exactly what the new memory's `DERIVED_FROM` relationships point to. The model may
decline instead of inventing a pattern:

```json
{ "memory": null, "reason": "The selected memories do not contain a meaningful common pattern." }
```

(returned as `200`, not an error — declining is a correct outcome, not a failure).

Instead of listing `memoryIds` explicitly, expand one seed memory's bounded graph
neighborhood and reflect on whatever `active`, `user_stated` memories that neighborhood
contains:

```bash
curl -X POST http://localhost:3000/api/v1/memories/reflect \
  -H "Content-Type: application/json" \
  -d '{ "memoryIds": ["<SEED_ID>"], "includeGraph": true, "depth": 2, "maxNodes": 20 }'
```

This runs the same bounded BFS as `/graph`, then reflects once on the eligible result —
it never recurses, and never generates a reflection for every node in that neighborhood.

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

Lifecycle ([lifecycle/](src/modules/memories/lifecycle/)) follows the same split. Unit
tests cover the pure policy functions directly — reinforcement, effective-strength decay
at various ages, and the archive decision (weak+old+unimportant archives; recent doesn't;
still-strong doesn't; importance-protected doesn't, even if old and weak) — with no HTTP
layer or database involved. Integration tests then exercise the real thing end to end
against Postgres: a memory returned by search actually gains `accessCount`/`strength` on
its *next* fetch; a memory matched by both semantic and keyword retrieval still counts as
one access, not two; archived memories disappear from search and the default list but
stay in the database and reappear via `?status=archived` or after `/restore`; and —
importantly — running `LifecycleService.runMaintenance()` twice in a row archives nothing
new the second time, directly demonstrating the idempotency guarantee described in
Database above (since `createdAt`/`lastAccessedAt` are otherwise fixed once a memory
exists, these tests backdate them directly via Prisma to simulate age without waiting).

Conflicts ([tests/conflicts/](tests/conflicts/)) and consolidation
([tests/consolidation/](tests/consolidation/)) reuse the same `FakeLLMProvider` from
Phase 2, dispatching its canned response by inspecting the prompt text (`"New memory:"`
for conflict analysis vs. `"Source memories:"` for consolidation vs. the extraction
prompt), since one fake instance backs the whole app. Integration tests cover: each
relationship type persisting correctly (`SUPERSEDES` flips the target's status,
`REFINES`/`COEXISTS` don't); a relationship below the confidence threshold not being
persisted; a `SUPERSEDES` claim being rejected when the "source" is actually older than
the candidate (direction validation); a new memory being persisted even when conflict
analysis itself throws; and `SUPERSEDED` memories being excluded from candidate
retrieval, the same way archived ones are. `ConflictRepository` additionally has direct
unit tests (no HTTP layer) for the two invariants that matter most at the data layer:
a self-relationship is rejected, and an identical (source, target, type) triple is
idempotent rather than a duplicate row. Consolidation's tests cover the success path
(new memory created, sources archived, `CONSOLIDATES` provenance recorded) and both
required atomicity cases explicitly: an LLM failure and an embedding failure after the
LLM succeeds each leave the source memories completely untouched and create no new row —
proving there's no code path where a partial consolidation can exist.

Graph tests ([tests/graph/](tests/graph/)) build small, exact relationship topologies
directly via Prisma (a chain, a star, a cycle, a pair linked by two different relationship
types at once) rather than going through any LLM-driven flow, since graph traversal
correctness needs deterministic, hand-specified edges — not realistic content. They cover
depth limiting, `maxNodes` limiting (root always kept), cycle safety, no duplicate nodes,
traversal in both directions over a single fixed-direction edge, ARCHIVED/SUPERSEDED
exclusion, invalid `depth`/`maxNodes` rejection, and a 404 for a nonexistent root — plus
`/related`'s narrower one-hop behavior and its `limit` parameter. Reflection tests
([tests/reflection/](tests/reflection/)) extend the same `FakeLLMProvider` dispatch
pattern with a third prompt marker (`"Memories:"`), and cover: a successful reflection's
shape (`semantic`, `llm_derived`, embedded, `DERIVED_FROM` relationships to exactly its
cited evidence); evidence-id validation (an id the model wasn't actually given is
rejected); every source-validity rule (`ARCHIVED`/`SUPERSEDED`/`LLM_DERIVED` sources all
rejected, the last one checked both generically and against an actual prior reflection
end-to-end); both required atomicity cases (LLM failure, embedding failure after LLM
success — each leaves the database completely unchanged); the empty-reflection path
persisting nothing; and request-shape validation (duplicate ids, below-minimum,
above-maximum, and the `includeGraph` mode's exactly-one-seed-id rule). The
`includeGraph` tests additionally capture the actual prompt text sent to the LLM to
assert *which* memories were and weren't included — proving depth/maxNodes bounds and the
ACTIVE+USER_STATED filter are applied to the expanded evidence pool, not just documented.
Finally, a few origin-focused cases in `memory-search.test.ts` insert a `llm_derived`
memory directly (via `MemoryRepository.createWithEmbedding`, bypassing `/reflect` entirely
for speed) to prove search exposes `origin` on every result, reflections remain fully
searchable, and the small origin ranking penalty only breaks near-ties — a genuinely more
relevant `llm_derived` result still outranks a barely-relevant `user_stated` one.

## Development

```bash
pnpm dev     # start with hot reload (tsx watch)
pnpm lint    # eslint
pnpm format  # prettier --write
pnpm build   # type-check and compile to dist/
```

## Future Roadmap

Phase 7 intentionally stops at *one bounded, explicitly-triggered* graph traversal or
reflection per request — nothing decides on its own *when* to explore the graph or
generate a reflection, and a reflection is never chained into another reflection (see
Part 9's recursion guard). There's also no ranked/weighted graph traversal (a relationship
with `confidence: 0.51` and one with `confidence: 0.99` are equally traversable today) and
no visualization layer — `/graph`'s JSON is shaped for one, but building it is explicitly
out of scope here. An agent that decides for itself when to call `/reflect`, walks the
graph to answer multi-hop questions unprompted, or runs reflection on a schedule is
explicitly Phase 8's job, not this one. Planned future phase:

```
Phase 8 — Agent Integration + Evaluation
```
