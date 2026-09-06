<img src="showcase/memora.png" alt="Memora logo" width="72">

# Memora

Memora is a long-term memory engine for AI agents. It turns raw conversation into
durable, ranked, evolving memories — deciding what's worth keeping, retrieving only
what's relevant to the question at hand, forgetting what's gone stale, resolving
conflicts when the user's answer changes, and deriving higher-level patterns without
ever pretending an inference is a fact. It ships with a typed SDK, a working demo agent,
and a deterministic evaluation suite that measures retrieval quality with real numbers.

This README covers what Memora is and why. If you're about to work in the codebase, see
**[docs/](docs/)** for how it's built: architecture and layering, the data model, four
requests traced file-by-file, the conventions every module follows, and how testing works.

## Why

A stateless LLM call forgets everything the moment its response streams back. The usual
workaround — replaying the entire conversation history into every request — doesn't
scale: it's expensive, it hits context limits, and it can't tell a fact the user stated
once from something said in passing or a question they merely asked. What an agent
actually needs is a *memory*, not a transcript: something that decides what's worth
keeping, retrieves only what's relevant right now, evolves as new information arrives,
and is honest about the difference between what the user said and what the system
merely inferred.

Memora is that memory layer.

## What it does

- **Remembers** — extracts durable facts from a conversation with an LLM, deduplicates
  them against what's already stored, and embeds them for later retrieval. A question
  ("Would MongoDB be a good choice?") is never mistaken for a stated preference.
- **Recalls** — hybrid semantic + keyword search, ranked by relevance, importance,
  confidence, and recency, with every score fully explainable — no black-box reranker.
- **Evolves** — retrieval reinforces a memory's strength; disuse lets it decay; a
  maintenance pass archives what's gone stale. Nothing is deleted, only archived.
- **Resolves conflicts** — when a new memory contradicts, refines, or coexists with an
  existing one, an LLM classifies the relationship and the app decides what to do with
  it; a superseded memory stops surfacing in search but is never destroyed.
- **Consolidates** — merges several related memories into one clearer memory, with full
  provenance back to the originals.
- **Reflects** — derives a higher-level pattern from a bounded set of related memories
  (walked through a relationship graph, not a fixed list) and stores it as its own kind
  of memory — clearly labeled as system-inferred, never disguised as something the user
  actually said, and never used as evidence for another inference.
- **Forgets** — archives what's no longer useful. Nothing is hard-deleted by the normal
  lifecycle; the data stays inspectable and reversible.

A small **SDK** and a working **demo agent** prove all of the above is actually usable
end to end, and a **deterministic evaluation suite** measures retrieval quality against
a real dataset instead of asserting it works.

## Architecture

```
                ┌──────────────┐
                │  AI Agent    │   src/modules/agent/ — a real consumer, not a shim
                └──────┬───────┘
                       │  HTTP
                       ↓
                ┌──────────────┐
                │ Memora SDK   │   src/sdk/ — thin typed client, no business logic
                └──────┬───────┘
                       │  HTTP
                       ↓
                ┌──────────────┐
                │ Memora API   │   Fastify + Zod
                └──────┬───────┘
                       │
          ┌────────────┼─────────────┬───────────────┬─────────────┐
          ↓            ↓             ↓               ↓             ↓
      Formation    Retrieval      Lifecycle      Conflicts /      Graph
                  & Ranking                     Consolidation
          │            │             │               │             │
          └────────────┴─────────────┴───────────────┴─────────────┘
                                       ↓
                    PostgreSQL + pgvector + MemoryRelationship
                                       ↓
                                  Reflection
                          (reads/writes the same tables above,
                           through the same LLM and embedding providers)
```

The agent isn't a separate service — it's one more module talking to the rest of the app
through the SDK exactly like an external integrator would. There's no message queue, no
worker, and no second database anywhere in this diagram; every arrow is a direct function
call or a plain HTTP request within one Node.js process (see "Design Decisions" for why).

Inside the API, every concern follows the same layering:

```
Route → Controller → Service → Repository → Prisma → PostgreSQL
```

Routes parse HTTP and hand off to a controller; the controller adapts HTTP to a service;
the service holds business logic; the repository is the only place that talks to
Prisma/SQL. Every service is built from the same small set of building blocks — one
`MemoryRepository`, one `LLMProvider` interface, one `EmbeddingProvider` interface — reused
across formation, retrieval, conflict resolution, consolidation, the graph, reflection,
and the agent. None of them re-implement another's job: formation never ranks, ranking
never re-extracts, lifecycle never re-decides what a memory means (only whether it stays
active), conflict resolution never re-ranks or re-decays, the graph never invents a
relationship (it only traverses what conflict resolution, consolidation, and reflection
already created), and the agent never touches the database directly.

| Module | Responsibility |
| --- | --- |
| [`memories/`](src/modules/memories/) | CRUD, hybrid search & ranking, lifecycle (reinforcement/decay/archive) |
| [`memory-formation/`](src/modules/memory-formation/) | LLM-based extraction from conversation, deduplication, embedding |
| [`embeddings/`](src/modules/embeddings/) | Embedding provider abstraction (real + deterministic fake) |
| [`conflicts/`](src/modules/conflicts/) | Detects and classifies relationships between memories |
| [`consolidation/`](src/modules/consolidation/) | Merges related memories into one, with provenance |
| [`graph/`](src/modules/graph/) | Bounded traversal over memory relationships |
| [`reflection/`](src/modules/reflection/) | Derives and grounds higher-level patterns from evidence |
| [`agent/`](src/modules/agent/) | Reference agent built entirely on the modules above |
| [`sdk/`](src/sdk/) | Thin typed HTTP client for any agent to integrate with |
| [`evaluation/`](src/evaluation/) | Deterministic retrieval + quality benchmark suite |

For a file-by-file trace of what actually happens on a real request (search, extraction,
reflection, an agent chat turn), see [docs/request-lifecycle.md](docs/request-lifecycle.md).

## Core concepts

**Memory types** classify *what kind* of thing a memory is: `semantic` (a fact or
preference), `episodic` (something that happened), `procedural` (a rule to follow).

**Memory origin** is a provenance flag, not a type: `user_stated` (the default — the user
actually said this) or `llm_derived` (a reflection — the system inferred a pattern from
other memories). `origin` is never accepted as API input; the only code path that can
produce `llm_derived` is the reflection service, so a caller can never mint a fact that
merely *looks* user-stated.

**Memory status** tracks where a memory sits in its lifecycle: `active` (searchable),
`archived` (faded from disuse or manually retired), `superseded` (explicitly replaced by
newer, conflicting information). Archived and superseded memories are excluded from
search but never deleted — both are reversible.

**Three signals that look similar but aren't:**

| Field | Set by | Answers |
| --- | --- | --- |
| `importance` | The extraction LLM, at creation | *How significant is this, intrinsically?* |
| `confidence` | The extraction LLM, at creation | *How certain are we this is true?* |
| `strength` | Actual retrieval, over time | *How actively has this been used?* |

A memory can be high-importance-low-strength (a critical preference stated once, never
retrieved since) or low-importance-high-strength (a minor detail that keeps coming up).
`importance`/`confidence` never change after creation; `strength` is the only one that
evolves — and it deliberately never feeds back into ranking (see "Retrieval" below).

## Retrieval: hybrid search & explainable ranking

Vector similarity alone has a real weakness: exact terminology. If a memory says *"The
user prefers TypeScript for backend development"* and the query is just *"TypeScript"*, a
keyword match is more precise than a semantic approximation. But pure keyword search has
the opposite weakness — a paraphrased query with no shared words ("What programming
language does the user prefer for backend work?") would miss the memory entirely. Memora
runs both and blends them with three more signals that have nothing to do with query
wording at all:

| Signal | What it captures |
| --- | --- |
| Semantic search | Meaning similarity (pgvector cosine similarity) |
| Keyword search | Exact/lexical terminology (PostgreSQL full-text search) |
| Importance | How significant the memory is, intrinsically |
| Confidence | How reliable the memory is |
| Recency | Temporal relevance — newer memories rank slightly higher, all else equal |

```text
Query
  ↓
Embedding                              (query → vector)
  ↓
Semantic candidates (pgvector)  +  Keyword candidates (PostgreSQL full-text search)
  ↓
Merge candidates by id (dedup; 0 for whichever signal a candidate didn't match on)
  ↓
Per-candidate features: semantic, keyword, importance, confidence, recency
  ↓
Weighted score = Σ (weight × normalized signal)
  ↓
Sort (score → importance → createdAt → id), apply minScore
  ↓
Top-K memories (+ optional full score breakdown)
```

Weights are configurable (`.env`, must sum to ~1.0) and every ranking decision is
inspectable: pass `includeScores: true` on a search and get back exactly which signal
contributed what, per result — not a single opaque relevance number. The ranking formula
(`rankMemories`, `calculateFinalScore`) is pure, deterministic TypeScript with its own
unit tests, independent of the database — "given these inputs, this is the score" is a
claim this codebase can actually make, unlike with an LLM reranker.

A search does exactly two SQL queries regardless of how many candidates come back — one
semantic, one keyword — each returning full rows, not just ids; there's no per-candidate
follow-up query. Retrieved memories reinforce their own `strength`, but strength never
feeds back into ranking itself: since retrieval *causes* reinforcement, using it as a
ranking signal would create a feedback loop (retrieved → stronger → ranked higher →
retrieved more) that has nothing to do with relevance to the query.

## Memory lifecycle

Every memory tracks `accessCount`, `lastAccessedAt`, and `strength`. Being returned by a
search reinforces it (`strength` increases, capped at a maximum) — matched by both
semantic and keyword retrieval still counts as exactly one access. Left unused, a
memory's *effective* strength decays over time — computed fresh every time maintenance
runs (`effectiveStrength = strength × exp(-ageInDays / decayDays)`), never written back to
the row, so running maintenance repeatedly is always safe: there's no accumulated-decay
bug to have, because nothing about decay is ever persisted. A memory is archived only
when it's simultaneously old, weak, *and* below an importance-protection threshold — a
genuinely important memory is never auto-archived just for going quiet.

```bash
pnpm memory:lifecycle
```

```text
Processed: 100
Reinforced: 0
Archived: 4
Skipped: 96
```

("Reinforced" is always 0 here — maintenance only decays/archives; reinforcement happens
exclusively through actual retrieval.)

## Conflict resolution & consolidation

When a new memory is created, it's compared against a handful of similar existing
memories, and an LLM classifies how the two relate: `SUPERSEDES` (the new one replaces
the old), `REFINES` (adds detail without invalidating it), or `COEXISTS` (both stay true).
The LLM never writes to the database — it only proposes a classification, and the app
gates it with a confidence threshold, a direction check (only a genuinely newer memory
can supersede an older one), and a check that the LLM didn't reference an id it was never
shown. A `SUPERSEDES` relationship flips the older memory to `superseded`; conflict
analysis failing never blocks the new memory from being saved.

```
New memory created
        ↓
Find similar ACTIVE memories  →  none found?  →  done
        ↓
LLM classifies the relationship
        ↓
Confidence threshold, direction check, hallucinated-id check
        ↓
Accepted?  →  no  →  discarded — the new memory is persisted either way
        ↓ yes
Create the relationship (+ flip target to SUPERSEDED, only for SUPERSEDES)
```

Consolidation is explicit and caller-triggered: give it a set of active memories, and an
LLM merges them into one clearer memory. Unlike conflict resolution, the LLM call and the
new embedding both have to succeed *before* anything is written — a failure at either
step leaves the sources completely untouched. The sources are archived (never deleted),
with a relationship recording exactly where the new memory came from.

## Memory graph & reflection

Every relationship between memories — `SUPERSEDES`, `REFINES`, `COEXISTS`, plus
provenance edges from consolidation and reflection — lives in one relational table. That
table *is* the memory graph; there's no separate graph database. Traversal is a bounded
breadth-first search in the application layer, batched one level at a time (not one query
per node), with hard caps on depth and node count so it's never an unbounded walk:

```
GET /memories/:id/graph?depth=2&maxNodes=50
        ↓
Fetch root memory (included regardless of its own status)
        ↓
Batch-fetch relationships + candidate neighbors, one BFS level at a time,
keeping only ACTIVE neighbors, until depth/maxNodes is reached
        ↓
nodes = every memory visited; relationships = every edge between two included nodes
```

A relationship is stored with one fixed direction, but traversal treats every edge as
navigable both ways — starting from B and finding "A supersedes B" still reaches A.
`GET /:id/related` is the simpler one-hop version: direct neighbors via explicit
relationship edges, no traversal, no semantic search.

**Reflection** asks the LLM to find a higher-level pattern across a bounded set of
memories (given explicitly, or gathered by expanding the graph around one seed memory)
and, conservatively, either produces a new memory or explicitly declines rather than
inventing one:

```
Load + validate source memories (active, user-stated — never a prior reflection)
        ↓
LLM proposes a reflection, or declines
        ↓
Declined?  →  nothing persisted — "no pattern" beats an invented one
        ↓ no
Verify every cited evidence id actually belongs to the supplied memories
        ↓
Generate an embedding for the reflection (before any write happens)
        ↓
Create the memory (origin = llm_derived) + a provenance relationship to each
piece of evidence cited — sources are never modified or archived
```

A reflection can never be built from another reflection — recursive inference is rejected
outright. Search exposes `origin` on every result and applies a small ranking nudge so a
user-stated memory wins a near-tie against an equally-relevant reflection, without ever
burying a reflection that's genuinely more relevant.

## Agent integration

The demo agent is the reference example, but any AI agent can integrate the same way,
using the SDK:

```ts
import { MemoraClient } from './src/sdk/index.js';

const memora = new MemoraClient({ baseUrl: 'http://localhost:3000' });

// After a conversation turn:
await memora.remember({
  conversation: [
    { role: 'user', content: 'I prefer TypeScript and PostgreSQL for backend projects.' },
  ],
});

// Before answering a new question, later — possibly in a new process, new session:
const memories = await memora.recall({ query: 'What backend stack does the user prefer?' });
// memories[0] => { id, content: "...TypeScript and PostgreSQL...", origin: 'user_stated', score: 0.8x }

// If a memory turns out to be stale or wrong:
await memora.forget(memories[0].id); // archives it — never a hard delete

// To derive a higher-level pattern from a handful of related memories:
const { memory, evidence } = await memora.reflect({ memoryIds: memories.map((m) => m.id) });
```

`MemoraClient` is deliberately thin: one private request helper and six public methods —
`remember`, `recall`, `forget`, `reflect`, `getMemory`, `getRelatedMemories` — each a
direct, typed call to one existing endpoint. It throws `MemoraApiError` (carrying the
server's error code and status) for a rejected request and `MemoraNetworkError` for an
unreachable server, never a generic, unstructured `Error`. Nothing in the SDK talks to
Postgres, an LLM, or an embedding model directly — those concerns stay entirely
server-side.

The demo agent (`POST /api/v1/agent/chat`) wires the same building blocks the rest of the
API already exposes — hybrid search for recall, the same extraction pipeline for memory
formation — so there's no second retrieval or extraction pipeline to keep in sync with
the real ones:

```
User message
     ↓
Recall relevant memories (small top-K, not the whole memory table)
     ↓
Build a memory-aware prompt, labeling each memory USER-STATED or DERIVED REFLECTION
     ↓
Ask the LLM for a response
     ↓
Return the response, then form new memories from this exchange in the background
```

The prompt instructs the model to treat user-stated memories as strong evidence and
derived reflections as a softer contextual hint, to never state uncertain information as
fact, to prefer newer/higher-confidence memories when two conflict, and never to mention
the memory system's internals unless asked.

**Failure behavior** — three things can fail independently in one chat turn, and only one
of them is allowed to fail the request:

| Step | On failure | Why |
| --- | --- | --- |
| Recall | Logged; the turn continues with zero memories | Answering without long-term memory beats not answering at all |
| LLM response generation | Returns an error | There's no response to fall back to — this is the one thing the caller asked for |
| Memory formation (after the response) | Logged and swallowed; the response already returned is unchanged | A memory that fails to form is a missed improvement, not a reason to fail an answer already given |

`debug: true` on the chat request exposes exactly which memories were retrieved vs.
actually used, and their scores and origins — nothing internal beyond that.

## Evaluation

Retrieval quality is measured, not asserted. A ~25-memory, ~26-query realistic corpus
(semantic, paraphrased, and keyword queries; a genuine supersession pair; a refinement
pair; an archived memory; a derived reflection) is scored with four standard IR metrics,
computed against the real ranking code and a real PostgreSQL full-text index — no live
LLM or embedding API calls, so the numbers below are reproducible with `pnpm evaluate`
and no API key.

| Metric | Formula | Question it answers |
| --- | --- | --- |
| Recall@K | \|relevant ∩ top-K\| / \|relevant\| | Of everything relevant, how much did we find in the top K? |
| Precision@K | \|relevant ∩ top-K\| / K | Of what we returned, how much was actually relevant? |
| Hit Rate@K | 1 if any relevant result is in the top K, else 0 | Did we find *at least one* right answer? |
| MRR | mean of 1 / (rank of first relevant result) | How high did we rank the *first* right answer? |

**Actual results from a real `pnpm evaluate` run:**

```
                 Recall@1   Recall@5   Precision@5   HitRate@5   MRR
Keyword Only       0.25       0.25       0.19          0.25        0.25
Memora Hybrid      0.73       0.96       0.19          0.96        0.81
```

Hybrid retrieval finds the right memory in the top 5 for 96% of queries with ground
truth (vs. 25% for exact keyword matching alone) and ranks it *first* 73% of the time —
that gap is the entire case for ranking existing at all. Precision@5 is nearly identical
between the two simply because most queries here have 1-2 relevant memories out of a
5-slot window; Recall/HitRate/MRR are what actually distinguish "found the right answer"
from "found *an* answer". Exact decimals can drift a point or two between runs (ties among
equally-irrelevant keyword rows aren't given a secondary sort), but the gap is stable —
`pnpm evaluate` enforces minimums and exits non-zero on a real regression.

Alongside retrieval, the same run checks — against the real services, each isolated so
one check's fixtures can't crowd out another's — that a near-duplicate candidate
deduplicates within one batch, that a genuinely newer conflicting memory actually flips
the older one to superseded, that archived/superseded memories never leak into results,
and five reflection-grounding cases (a fully-grounded reflection, one citing a subset of
its evidence, one with hallucinated evidence, one that's recursive, and one that correctly
declines) all behave exactly as they should.

`pnpm evaluate:llm` is a small, separate, optional check that exercises a real LLM for the
one thing the deterministic suite can't judge — whether a real model actually declines to
extract a memory from a question rather than a statement. It's never required: `pnpm
evaluate` doesn't depend on it, and it skips instantly and cleanly with no API key set.

## See it work in under 5 minutes

```bash
docker compose up --build   # or pnpm dev, if you're running Postgres yourself
pnpm demo                    # in a second terminal
```

1. **State a preference.** `You: I prefer MongoDB for backend projects.` — the agent
   answers, and the exchange is extracted into a memory in the background.
2. **Ask a related question, later.** `You: What database do I use?` — the response cites
   the MongoDB preference; `debug: true` shows exactly which memory was retrieved and its
   score.
3. **Change the preference.** `You: I've switched to PostgreSQL and now prefer
   PostgreSQL.` — conflict resolution runs automatically.
4. **Inspect the result.** `curl http://localhost:3000/api/v1/memories?status=superseded`
   — the MongoDB memory is now `superseded`, and `GET /memories/<id>/relationships` shows
   the `supersedes` edge with the model's stated reason.
5. **Ask again.** `You: What database do I currently prefer?` — the answer now reflects
   PostgreSQL, the newer active memory, not the superseded one.
6. **Run the benchmark.** `pnpm evaluate` — the real Recall/Precision/MRR numbers above,
   computed live, plus the same supersession mechanism verified as a pass/fail check.

## API

Base path: `/api/v1/memories`, except memory formation (`/api/v1/memory`) and the agent
(`/api/v1/agent`). Interactive docs (Swagger UI): `http://localhost:3000/docs`.

| Area | Endpoint |
| --- | --- |
| Memory | `POST /api/v1/memories` · `GET /api/v1/memories/:id` · `GET /api/v1/memories` · `PATCH /api/v1/memories/:id` · `DELETE /api/v1/memories/:id` |
| Formation | `POST /api/v1/memory/extract` · `POST /api/v1/memory/extract-and-save` |
| Retrieval | `POST /api/v1/memories/search` |
| Lifecycle | `POST /api/v1/memories/:id/archive` · `POST /api/v1/memories/:id/restore` · `GET /api/v1/memories/lifecycle/stats` |
| Relationships / conflicts | `GET /api/v1/memories/:id/relationships` · `POST /api/v1/memories/:id/resolve-conflicts` |
| Consolidation | `POST /api/v1/memories/consolidate` |
| Graph | `GET /api/v1/memories/:id/graph` · `GET /api/v1/memories/:id/related` |
| Reflection | `POST /api/v1/memories/reflect` |
| Agent | `POST /api/v1/agent/chat` |
| Health | `GET /health` · `GET /health/db` |

**Create and search memories**

```bash
curl -X POST http://localhost:3000/api/v1/memories \
  -H "Content-Type: application/json" \
  -d '{ "memoryType": "semantic", "content": "User prefers PostgreSQL.", "importance": 0.8, "confidence": 0.95 }'

curl -X POST http://localhost:3000/api/v1/memories/search \
  -H "Content-Type: application/json" \
  -d '{ "query": "What database does the user prefer?", "includeScores": true }'
```

```json
{
  "query": "What database does the user prefer?",
  "memories": [
    {
      "id": "...", "content": "User prefers PostgreSQL.", "memoryType": "semantic",
      "importance": 0.8, "confidence": 0.95, "status": "active", "origin": "user_stated",
      "similarity": 0.43, "score": 0.55,
      "scoreBreakdown": { "semantic": 0.43, "keyword": 0, "importance": 0.8, "confidence": 0.95, "recency": 1.0 }
    }
  ]
}
```

**Extract memories from a conversation**

```bash
curl -X POST http://localhost:3000/api/v1/memory/extract-and-save \
  -H "Content-Type: application/json" \
  -d '{ "conversation": [{ "role": "user", "content": "I prefer TypeScript for backend development." }] }'
```

**Archive / restore, relationships, consolidation, graph, reflection**

```bash
curl -X POST http://localhost:3000/api/v1/memories/<ID>/archive
curl -X POST http://localhost:3000/api/v1/memories/<ID>/restore
curl http://localhost:3000/api/v1/memories/<ID>/relationships
curl -X POST http://localhost:3000/api/v1/memories/consolidate -d '{ "memoryIds": ["<ID_1>", "<ID_2>"] }'
curl "http://localhost:3000/api/v1/memories/<ID>/graph?depth=2&maxNodes=50"
curl "http://localhost:3000/api/v1/memories/<ID>/related?limit=10"
curl -X POST http://localhost:3000/api/v1/memories/reflect -d '{ "memoryIds": ["<ID_1>", "<ID_2>"] }'
```

A reflection may decline instead of inventing a pattern — this returns `200`, not an
error, since declining is a correct outcome:

```json
{ "memory": null, "reason": "The selected memories do not contain a meaningful common pattern." }
```

**Chat with the demo agent**

```bash
curl -X POST http://localhost:3000/api/v1/agent/chat \
  -H "Content-Type: application/json" \
  -d '{ "message": "What backend stack should I use?", "debug": true }'
```

```json
{
  "response": "Based on your stated preferences, TypeScript with PostgreSQL is a solid fit.",
  "memoriesUsed": [
    { "id": "...", "content": "I prefer TypeScript for backend development.", "origin": "user_stated", "score": 0.87 }
  ],
  "debug": { "memoriesRetrieved": 5, "memoriesUsed": 1, "memories": [ "..." ] }
}
```

## Database

Schema lives in [prisma/schema.prisma](prisma/schema.prisma); migrations in
`prisma/migrations/` are the source of truth (no `prisma db push`). The connection URL is
configured in [prisma.config.ts](prisma.config.ts), read from `DATABASE_URL` — required
as of Prisma 7, which no longer ships a built-in query engine binary (connected here via
`@prisma/adapter-pg`). The generated client lives at `src/generated/prisma` (gitignored)
and is re-exported through `src/prisma-client.ts`.

```bash
pnpm prisma:migrate   # create/apply a migration in development
pnpm prisma:deploy    # apply existing migrations (used in Docker)
pnpm prisma:generate  # regenerate the Prisma Client after schema changes
```

**Vectors.** The `memories` table has an `embedding vector(1536)` column (1536 is
`text-embedding-3-small`'s native output size). Prisma has no native `vector` type, so
it's declared `Unsupported("vector(1536)")` and every embedding read/write goes through
hand-written, parameterized raw SQL — never string concatenation. There's deliberately no
approximate vector index yet: at this dataset size an exact sequential scan over
`embedding <=> query` is fast and always exactly correct; an `ivfflat`/`hnsw` index only
pays off once a scan is actually slow (tens of thousands of rows and up) and trades some
recall for speed — not worth taking on prematurely.

**Full-text search.** Keyword retrieval uses PostgreSQL's built-in
`to_tsvector`/`ts_rank`, backed by a GIN index (added immediately, unlike the vector
index above — a GIN index is exact, so there's no recall trade-off to defer).

**Relationships.** One table, `memory_relationships`, holds every `SUPERSEDES` /
`REFINES` / `COEXISTS` / `CONSOLIDATES` / `DERIVED_FROM` edge — `sourceMemoryId` is always
the newer/derived memory, `targetMemoryId` the older/evidence one. A unique constraint on
`(source, target, type)` makes creating the same relationship twice a no-op, and a
database `CHECK` constraint backstops the self-relationship rule at the data layer. This
table doubles as the memory graph (see "Memory Graph & Reflection" above) — there's no
separate graph store.

**No N+1s.** A search is exactly two SQL queries regardless of candidate count; a graph
traversal batch-fetches one whole BFS level per query, never one query per node.

## Tech stack

- **Fastify** — low-overhead HTTP server with a first-class plugin/schema system
- **Prisma 7** — type-safe database access and migrations, connected via `@prisma/adapter-pg`
- **Zod** — single source of truth for request validation, OpenAPI schema generation, and
  validating raw LLM output before it's ever trusted
- **PostgreSQL + pgvector + full-text search** — one database for records, embeddings,
  *and* keyword search — no separate vector database, no search engine
- **Vitest** — integration tests against a real database; LLM/embedding calls are tested
  against deterministic fakes, never a real API
- **TypeScript (strict)**

## Getting started

```bash
pnpm install
docker compose up --build
```

This starts PostgreSQL and the API together, applying migrations automatically, then
listens on `http://localhost:3000`. `docker compose down` stops everything.

**Without Docker:**

```bash
cp .env.example .env   # point DATABASE_URL at your own Postgres if needed
pnpm install
pnpm prisma:migrate
pnpm dev
```

Set `LLM_API_KEY` to use extraction/agent/conflict/reflection endpoints (an OpenAI key)
and `EMBEDDING_API_KEY` to use search/extraction (also OpenAI). Everything else — CRUD,
lifecycle, the graph — works with no key configured at all; endpoints that do need one
return a clean error until it's set.

**Once running**, try the evaluation suite or the interactive demo:

```bash
pnpm evaluate         # deterministic retrieval + quality metrics — no API key, no
                       # running server needed either (talks to Postgres directly)
pnpm evaluate:llm      # optional real-LLM sanity check — skips cleanly with no key
pnpm demo              # interactive CLI over the demo agent — needs the API running
```

`pnpm evaluate` clears the `memories` table and seeds its own dataset — point it at a
dedicated/test database, not one with data you want to keep.

## Testing

```bash
pnpm test        # run once
pnpm test:watch  # watch mode
```

Tests are real integration tests — Fastify's `inject()` (or, for the SDK, a real
`app.listen()` on an ephemeral port) against the actual app wired to a real PostgreSQL
database, no mocked Prisma. LLM and embedding calls are never real: a deterministic fake
embedding provider hashes each word into a bucket so texts sharing vocabulary get
genuinely higher similarity than unrelated ones — enough to assert real ranking behavior
without a network call — and a scriptable fake LLM provider dispatches by inspecting the
prompt text, since every module shares one fake instance per test run.

Pure logic — ranking, lifecycle policy, evaluation metrics — has its own unit tests with
no HTTP layer, no database, and no fakes at all, so correctness claims about the scoring
formula don't depend on anything running. Everything that mutates state (conflict
resolution, consolidation, reflection) has explicit atomicity tests: an LLM failure or an
embedding failure leaves the database completely untouched, with no partial writes
possible.

## Design decisions

| Decision | Instead of | Why |
| --- | --- | --- |
| PostgreSQL + a relationship table for the memory graph | Neo4j / a dedicated graph database | The graph is small and bounded, and already lives next to the data it connects — a second database is a second thing to run and keep in sync for a graph that never needs unbounded multi-hop traversal |
| pgvector | A separate vector database (Pinecone, Weaviate, ...) | One database, one connection pool, one backup story; joining vector search against relational filters is a single SQL query instead of a cross-system merge |
| Bounded BFS in the application layer | A graph database's native traversal engine | A hard-capped depth and node count is a small, predictable amount of work — a few batched SQL queries, not infrastructure |
| Manual, explicitly-triggered reflection | A background worker / scheduled job | No queue, no worker process, no retry policy to design — reflection happens exactly when asked and nowhere else, which keeps its behavior fully covered by deterministic tests instead of "eventually, probably" |
| A thin SDK (typed `fetch` wrapper) | LangChain / a full agent framework | The value here is the memory engine itself; a framework would obscure exactly which HTTP call does what |
| One Node.js process, no queues/workers/multi-tenancy | A distributed, production-shaped platform | The goal is a memory *model* that's correct and easy to read end to end, not infrastructure that merely proves it can scale |

## Scope

Deliberately out of scope, not missing by accident: ranked/weighted graph traversal, a
graph visualization layer, automatic or scheduled reflection/consolidation, replaying raw
conversation history across turns (each agent turn recalls from persisted memory instead
— that's the mechanism this whole project exists to demonstrate), authentication,
multi-tenancy, and production deployment tooling. All excluded so the memory model stays
the thing being evaluated, not the infrastructure around it.
