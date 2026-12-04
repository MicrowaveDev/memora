<img src="showcase/public/memora.png" alt="Memora logo" width="72">

# Memora

Memora is a self-hosted, OpenAI-compatible **memory proxy**. Point your existing OpenAI
client at it, pass a session id, and every chat completion transparently gains long-term
memory: Memora recalls what it knows about the user, injects it into the request, forwards
the call to your real LLM provider with your own API key, returns the provider's response
**verbatim**, and — in the background — learns durable facts from the exchange for next
time.

You keep everything else exactly as it is. Tool calling, streaming, `response_format`,
your model choice, your key — all untouched. Memora only wraps the context window and the
persistence around it.

This README covers what Memora is and how to run it. If you're working in the codebase,
see **[docs/](docs/)** for how it's built: the architecture, the data model, the request
lifecycle traced file-by-file, the conventions every module follows, and how testing works.

## Why

A stateless LLM call forgets everything the moment its response streams back. The usual
workaround — replaying the entire conversation history into every request — doesn't scale:
it's expensive, it hits context limits, and it can't tell a fact the user stated once from
something said in passing or a question they merely asked.

The other options all cost you integration work: a memory SDK means wiring `remember()`
and `recall()` calls into your agent by hand; a memory API means a second service to call
on every turn. Memora takes neither approach. It sits **in front of** the LLM as a drop-in
replacement for the OpenAI base URL, so an app that already speaks the chat-completions API
gets memory by changing one line — the `base_url` — and nothing else.

## How it works

```
  ┌─────────────────────────────────────────────┐
  │           your app (any OpenAI SDK)          │
  │    base_url → Memora · x-memora-session-id   │
  └───────────────────────┬─────────────────────┘
                          │
                          ▼
  ┌─────────────────────────────────────────────┐    your key     ┌───────────────┐
  │   Memora   POST /v1/chat/completions         │ ──────────────► │  upstream LLM │
  │                                              │                 │  (OpenAI, …)  │
  │   recall ▸ inject ▸ forward ▸ return ▸ save  │ ◄────────────── │               │
  └───────────────────────┬─────────────────────┘  response (raw) └───────────────┘
                          │
                          ▼
  ┌─────────────────────────────────────────────┐
  │             PostgreSQL + pgvector            │
  │        memories · relationships · sessions   │
  └─────────────────────────────────────────────┘
```

Your app points at Memora, your key passes straight through to the real LLM, and all state
lives in one Postgres. Concretely, change your client's base URL to Memora and add one header:

```python
from openai import OpenAI

client = OpenAI(
    base_url="http://localhost:3000/v1",   # <- Memora, instead of api.openai.com/v1
    api_key="sk-...your-own-openai-key",     # <- your key, forwarded upstream, never stored
)

resp = client.chat.completions.create(
    model="gpt-4o-mini",
    messages=[{"role": "user", "content": "What database should I use for my backend?"}],
    extra_headers={"x-memora-session-id": "user-123"},   # <- ties turns to one memory
)
```

On each request Memora:

```
POST /v1/chat/completions   (x-memora-session-id: user-123)
   ↓
Recall long-term memories relevant to the newest user message (hybrid search)
Fold older turns of this session into a rolling summary (kept per session id)
   ↓
Inject both as one leading system message; forward the request upstream
with the caller's own Authorization header
   ↓
Return the provider's response to the client VERBATIM (streaming piped straight through)
   ↓
In the background, fire-and-forget: extract durable facts from this exchange and store them
```

A few rules keep it safe and predictable:

- **No session id → pure passthrough.** Memora forwards the request unchanged and saves
  nothing. You opt a conversation into memory by giving it an id.
- **Only user turns inject and save.** A tool-result follow-up (the message after a tool
  call) is forwarded untouched, so Memora never interferes mid-tool-loop.
- **The response is never rewritten.** Status, headers, and body — including tool calls —
  are relayed exactly as the upstream provider sent them.
- **Saving can't break a request.** Memory formation runs *after* the response is returned
  and its failures are swallowed; recall and summarization failures fall back to answering
  with less (or no) memory rather than erroring.

Your key is read from the `Authorization` header, forwarded to the upstream provider, and
never persisted. The upstream provider is configurable (`PROXY_UPSTREAM_BASE_URL`) — point
it at OpenAI, a compatible gateway, or any OpenAI-shaped endpoint.

## Getting started

```bash
pnpm install
docker compose up --build
```

This starts PostgreSQL and Memora together, applies migrations automatically, and listens
on `http://localhost:3000`. `docker compose down` stops everything.

**Without Docker:**

```bash
cp .env.example .env   # point DATABASE_URL at your own Postgres if needed
pnpm install
pnpm prisma:migrate
pnpm dev
```

Memora needs two keys of its own to run the memory engine (separate from the per-request
key your client forwards for the actual completion):

- `LLM_API_KEY` — used to extract facts from conversations and to summarize older turns.
- `EMBEDDING_API_KEY` — used to embed memories and search queries.

Both are OpenAI keys by default. Without them the proxy still forwards completions, but the
memory layer can't form or recall anything.

## What it does under the hood

Everything below happens automatically inside the proxy — there are no endpoints to call.

- **Remembers** — extracts durable facts from each exchange, deduplicates them against
  what's stored, and embeds them for retrieval. A question ("Would MongoDB be a good
  choice?") is never mistaken for a stated preference.
- **Recalls** — hybrid semantic + keyword search, ranked by relevance, importance,
  confidence, and recency, with every score explainable — no black-box reranker.
- **Evolves** — retrieval reinforces a memory's strength; disuse lets it decay; a
  maintenance cron archives what's gone stale. Nothing is deleted, only archived.
- **Resolves conflicts** — when a new memory contradicts, refines, or coexists with an
  existing one, an LLM classifies the relationship and Memora acts on it; a superseded
  memory stops surfacing but is never destroyed.
- **Consolidates** (opt-in) — a maintenance cron can merge near-duplicate memories into one
  clearer memory, with provenance back to the originals.

## Retrieval: hybrid search & explainable ranking

Vector similarity alone has a real weakness: exact terminology. If a memory says *"The user
prefers TypeScript for backend development"* and the newest user message is just about
*"TypeScript"*, a keyword match is more precise than a semantic approximation. But pure
keyword search has the opposite weakness — a paraphrase with no shared words would miss the
memory entirely. Memora runs both and blends them with three more signals that have nothing
to do with wording:

| Signal | What it captures |
| --- | --- |
| Semantic search | Meaning similarity (pgvector cosine similarity) |
| Keyword search | Exact/lexical terminology (PostgreSQL full-text search) |
| Importance | How significant the memory is, intrinsically |
| Confidence | How reliable the memory is |
| Recency | Newer memories rank slightly higher, all else equal |

```text
Newest user message
  ↓
Embedding                              (text → vector)
  ↓
Semantic candidates (pgvector)  +  Keyword candidates (PostgreSQL full-text search)
  ↓
Merge candidates by id (dedup; 0 for whichever signal a candidate didn't match on)
  ↓
Per-candidate features: semantic, keyword, importance, confidence, recency
  ↓
Weighted score = Σ (weight × normalized signal)
  ↓
Sort (score → importance → createdAt → id)
  ↓
Top-K memories injected into the request
```

Weights are configurable (`.env`, must sum to ~1.0). The ranking formula (`rankMemories`,
`calculateFinalScore`) is pure, deterministic TypeScript with its own unit tests,
independent of the database — "given these inputs, this is the score" is a claim this
codebase can actually make, unlike with an LLM reranker. A search is exactly two SQL
queries regardless of how many candidates come back — one semantic, one keyword — each
returning full rows, so there's no per-candidate follow-up query.

Retrieved memories reinforce their own `strength`, but strength never feeds back into
ranking: since retrieval *causes* reinforcement, using it as a ranking signal would create
a feedback loop (retrieved → stronger → ranked higher → retrieved more) unrelated to
relevance.

## Memory lifecycle

Every memory tracks `accessCount`, `lastAccessedAt`, and `strength`. Being recalled
reinforces it (`strength` increases, capped at a maximum). Left unused, a memory's
*effective* strength decays over time — computed fresh every time the maintenance cron runs
(`effectiveStrength = strength × exp(-ageInDays / decayDays)`), never written back to the
row, so running maintenance repeatedly is always safe. A memory is archived only when it's
simultaneously old, weak, **and** below an importance-protection threshold — a genuinely
important memory is never auto-archived just for going quiet.

```bash
pnpm memory:lifecycle
```

```text
Processed: 100
Reinforced: 0
Archived: 4
Skipped: 96
```

("Reinforced" is always 0 here — the cron only decays/archives; reinforcement happens
exclusively through actual recall.)

## Conflict resolution & consolidation

When a new memory is formed, it's compared against a handful of similar existing memories,
and an LLM classifies how they relate: `SUPERSEDES` (the new one replaces the old),
`REFINES` (adds detail without invalidating it), or `COEXISTS` (both stay true). The LLM
never writes to the database — it only proposes a classification, and Memora gates it with
a confidence threshold, a direction check (only a genuinely newer memory can supersede an
older one), and a check that the LLM didn't reference an id it was never shown. A
`SUPERSEDES` relationship flips the older memory to `superseded`; conflict analysis failing
never blocks the new memory from being saved.

```
New memory formed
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

**Consolidation** is an opt-in maintenance cron, **off by default**. When enabled, it scans
active memories and merges clusters of near-duplicates into one clearer memory (the LLM
merge and the new embedding both have to succeed *before* anything is written — a failure
leaves the sources untouched; sources are archived, never deleted, with a `CONSOLIDATES`
relationship recording provenance). It's deliberately conservative to avoid collapsing
distinct facts into one blob: a high similarity threshold is the load-bearing guard, plus a
max-group-size cap and a no-reprocess rule per run.

```bash
pnpm memory:consolidate   # no-op unless MEMORY_CONSOLIDATION_ENABLED=true
```

## Configuration

All configuration is environment variables — see [.env.example](.env.example) for the full
annotated list. The ones you're most likely to touch:

| Variable | Default | What it does |
| --- | --- | --- |
| `PROXY_UPSTREAM_BASE_URL` | `https://api.openai.com/v1` | Where completions are forwarded |
| `PROXY_RECALL_LIMIT` | `5` | How many memories are injected per turn (`0` disables injection) |
| `LLM_API_KEY` / `LLM_MODEL` | — / `gpt-4o-mini` | Used for fact extraction and summarization |
| `EMBEDDING_API_KEY` / `EMBEDDING_MODEL` | — / `text-embedding-3-small` | Used to embed memories and queries |
| `CONVERSATION_SUMMARY_TRIGGER_CHARS` | `8000` | Session size (chars) before older turns are summarized |
| `CONVERSATION_KEEP_RECENT_MESSAGES` | `6` | How many recent turns are always kept verbatim |
| `MEMORY_CONSOLIDATION_ENABLED` | `false` | Turns the consolidation cron on |
| `MEMORY_*_WEIGHT` | see file | Ranking signal weights (must sum to ~1.0) |

## Maintenance crons

Memora is one HTTP process plus three optional maintenance scripts you schedule yourself
(cron, a scheduled job, etc.) — there's no background worker or queue:

```bash
pnpm memory:lifecycle     # decay + archive stale memories
pnpm memory:consolidate   # merge near-duplicates (opt-in; off by default)
pnpm memory:backfill      # one-off: embed any memories missing an embedding
```

## Database

Schema lives in [prisma/schema.prisma](prisma/schema.prisma); migrations in
`prisma/migrations/` are the source of truth (no `prisma db push`). The connection URL is
read from `DATABASE_URL` — required as of Prisma 7, which no longer ships a built-in query
engine binary (connected here via `@prisma/adapter-pg`). The generated client lives at
`src/generated/prisma` (gitignored) and is re-exported through `src/prisma-client.ts`.

```bash
pnpm prisma:migrate   # create/apply a migration in development
pnpm prisma:deploy    # apply existing migrations (used in Docker)
pnpm prisma:generate  # regenerate the Prisma Client after schema changes
```

**Vectors.** The `memories` table has an `embedding vector(1536)` column (1536 is
`text-embedding-3-small`'s native output size). Prisma has no native `vector` type, so it's
declared `Unsupported("vector(1536)")` and every embedding read/write goes through
hand-written, parameterized raw SQL — never string concatenation. There's deliberately no
approximate vector index yet: at this dataset size an exact sequential scan over `embedding
<=> query` is fast and always exactly correct; an `ivfflat`/`hnsw` index only pays off once
a scan is actually slow (tens of thousands of rows and up).

**Full-text search.** Keyword retrieval uses PostgreSQL's built-in `to_tsvector`/`ts_rank`,
backed by a GIN index (exact, so there's no recall trade-off to defer).

**Relationships.** One table, `memory_relationships`, holds every `SUPERSEDES` / `REFINES`
/ `COEXISTS` / `CONSOLIDATES` edge — `sourceMemoryId` is always the newer/derived memory,
`targetMemoryId` the older one. A unique constraint on `(source, target, type)` makes
creating the same relationship twice a no-op, and a database `CHECK` constraint backstops
the self-relationship rule at the data layer.

**Sessions.** One small `chat_sessions` row per `x-memora-session-id` holds the rolling
summary and how many turns it covers — the only state the proxy keeps between requests.

## Evaluation

Retrieval quality is measured, not asserted. A ~25-memory, ~26-query realistic corpus
(semantic, paraphrased, and keyword queries; a genuine supersession pair; a refinement
pair; an archived memory) is scored with four standard IR metrics against the real ranking
code and a real PostgreSQL full-text index — no live LLM or embedding API calls, so the
numbers are reproducible with `pnpm evaluate` and no API key.

| Metric | Formula | Question it answers |
| --- | --- | --- |
| Recall@K | \|relevant ∩ top-K\| / \|relevant\| | Of everything relevant, how much did we find in the top K? |
| Precision@K | \|relevant ∩ top-K\| / K | Of what we returned, how much was actually relevant? |
| Hit Rate@K | 1 if any relevant result is in the top K, else 0 | Did we find *at least one* right answer? |
| MRR | mean of 1 / (rank of first relevant result) | How high did we rank the *first* right answer? |

**Actual results from a real `pnpm evaluate` run:**

```
                 Recall@1   Recall@5   Precision@5   HitRate@5   MRR
Keyword Only       0.21       0.25       0.19          0.25        0.23
Memora Hybrid      0.67       0.96       0.19          0.96        0.78
```

Hybrid retrieval finds the right memory in the top 5 for 96% of queries with ground truth
(vs. 25% for exact keyword matching alone) and ranks it *first* 67% of the time — that gap
is the entire case for ranking existing at all. Alongside retrieval, the same run checks —
against the real services, each isolated — that a near-duplicate deduplicates within one
batch, that a genuinely newer conflicting memory flips the older one to superseded, and
that archived/superseded memories never leak into results. `pnpm evaluate` enforces minimum
thresholds and exits non-zero on a real regression.

### Real-model evaluation

The suite above uses a deterministic bag-of-words embedding stand-in so it runs with no API
key. To confirm the ranking holds up under real language understanding, the same code was
re-run against live OpenAI `text-embedding-3-small` vectors and `gpt-4o-mini` extraction:

- **Robust retrieval under noise.** Across **1,000 memories** with injected typos and
  grammatical noise, hybrid retrieval held **Recall@5 = 0.96** while keyword search collapsed
  to **0.12** — an **8× gap**. Semantic vectors shrug off misspellings that break exact matching.
- **End-to-end answer accuracy.** A LongMemEval-style run (real extraction → recall → answer →
  LLM-as-judge) scored **89% overall** (16/18), including **100% on temporal/conflict questions**
  (e.g. a salary updated 500K → 700K supersedes cleanly) and **100% on correct abstention** (the
  model declines to answer when nothing relevant was stored, instead of hallucinating).
- **The honest weak spot.** Broad, categorical, multi-hop, or aggregation questions land around
  **67%** — the root cause is that this is context-free nearest-neighbor similarity with no query
  understanding and no structured aggregation.

**Caveats:** these are small samples (18 QA questions, 1,000 memories) over short histories, and
the end-to-end number is LLM-judged — so it is **not** directly comparable to published LOCOMO or
LongMemEval figures, which run on different, larger corpora. It is a sanity check that the ranking
survives real embeddings, not a leaderboard claim.

`pnpm evaluate:llm` is a small, optional check that exercises a real LLM for the one thing
the deterministic suite can't judge — whether a real model actually declines to extract a
memory from a question rather than a statement. It skips cleanly with no API key set.

## Tech stack

- **Fastify** — low-overhead HTTP server with a first-class plugin system
- **Prisma 7** — type-safe database access and migrations, connected via `@prisma/adapter-pg`
- **Zod** — validates request bodies where needed, and validates raw LLM output before it's
  ever trusted
- **PostgreSQL + pgvector + full-text search** — one database for records, embeddings,
  *and* keyword search — no separate vector database, no search engine
- **Vitest** — integration tests against a real database; LLM/embedding calls are tested
  against deterministic fakes, never a real API
- **TypeScript (strict)**

## Testing

```bash
pnpm test        # run once
pnpm test:watch  # watch mode
```

Pure logic — ranking, lifecycle policy, consolidation grouping, evaluation metrics, and the
proxy's request transforms — has unit tests with no HTTP layer, no database, and no fakes,
so correctness claims about the scoring formula or the inject/forward logic don't depend on
anything running. The memory engine's end-to-end behavior (retrieval quality, deduplication,
conflict/supersession) is covered by the evaluation suite, which exercises the real services
against a real PostgreSQL database with deterministic fake LLM/embedding providers. See
[docs/testing.md](docs/testing.md).

## Design decisions

| Decision | Instead of | Why |
| --- | --- | --- |
| A transparent OpenAI-compatible proxy | A memory SDK or a memory API you call by hand | Memory with a one-line `base_url` change and zero new calls in your app; tool calling and everything else stay yours |
| Return the provider's response verbatim | Parsing/rewriting completions | Memora wraps the context window and persistence only — it never becomes a thing you have to keep compatible with every provider feature |
| pgvector + one relationship table | A separate vector/graph database | One database, one connection pool, one backup story; vector search against relational filters is a single SQL query |
| Fire-and-forget saving, fallback-on-failure recall | Blocking the response on the memory layer | The completion is the one thing the caller asked for; memory is an enhancement that must never fail it |
| Opt-in, cron-driven consolidation (off by default) | Automatic background merging | Merging near-duplicates is useful but risky (collapsing distinct facts corrupts data), so it's explicit, bounded, and guarded |
| One Node.js process + a few cron scripts | Queues, workers, multi-tenancy | A correct, readable memory model, not infrastructure that merely proves it can scale |

## Scope

Deliberately out of scope, not missing by accident: authentication, multi-tenancy, rate
limiting, a management UI, non-OpenAI-shaped upstreams, and automatic (non-cron)
maintenance. Memora is the memory layer and the proxy around it — nothing more.

## License

Released under the [MIT License](LICENSE) — free to use, modify, and distribute, with
attribution. © 2026 Nikesh Chaudhary.
