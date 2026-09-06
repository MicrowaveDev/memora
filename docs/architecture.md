# Architecture

## The layers

Every request flows through the same five layers, in the same order, everywhere in this
codebase:

```
Route → Controller → Service → Repository → Prisma → PostgreSQL
```

- **Route** (`*.routes.ts`) — registers a Fastify path with a Zod schema (body,
  querystring, params, and every response status) and points it at a controller method.
  This is the *only* place HTTP shows up — no route file contains business logic.
- **Controller** (`*.controller.ts`) — one thin method per route. Reads `req.params` /
  `req.body`, calls exactly one service method, shapes the reply. No branching logic
  beyond picking a status code (e.g. 201 vs 200 depending on whether something was
  created).
- **Service** (`*.service.ts`) — the actual business logic: validation that needs
  database state, orchestrating multiple repository calls, calling an LLM or embedding
  provider, deciding what's an error and what isn't. This is where you'll spend most of
  your reading time.
- **Repository** (`*.repository.ts`) — the only place that imports Prisma or writes raw
  SQL. Every other layer is Prisma-agnostic; if the ORM ever changed, only repository
  files would need to.
- **Provider** — not a layer in the request path, but a narrow interface a service
  depends on instead of a concrete implementation: `LLMProvider` (one method,
  `generateStructured(prompt, zodSchema)`) and `EmbeddingProvider` (`embed`/`embedBatch`).
  Real implementations call OpenAI; deterministic fakes (`FakeLLMProvider`,
  `FakeEmbeddingProvider`) back every test and the evaluation suite. A service never
  knows or cares which one it got.

Why this split, specifically: it means you can answer "is this correct?" about the
ranking formula or the lifecycle policy without a database, "is this endpoint wired up
right?" without a real LLM, and "does the whole pipeline work?" with both real, cheaply
faked — three different, narrow questions, each answerable independently. See
[testing.md](testing.md) for how that plays out in practice.

## Why no shared DI container

Every route plugin (`*.routes.ts`) builds its **own** copy of whatever it needs, from
`app.prisma` and whatever options were passed into it — it does not receive already-built
service instances from anywhere else. Concretely: `memory.routes.ts` and
`memory-formation.routes.ts` and `agent.routes.ts` each construct their own
`MemoryRepository`, and `agent.routes.ts` additionally constructs its own
`ConflictService` and `MemoryFormationService` — the exact same construction code that
`memory.routes.ts` and `memory-formation.routes.ts` already have.

This looks like duplication, and it is — a few lines of `new X(y, z)` repeated across two
or three files. It's a deliberate trade against the alternative (a shared container or a
singleton registry that hands out pre-built services), for a specific reason: every
module stays readable by opening exactly one file. `agent.routes.ts` shows you, in one
place, everything the agent depends on and how it's wired — you never have to chase a
service instance back through a container to find out what it actually is. At this
project's size, a handful of repeated three-line constructors is a much smaller cost than
an indirection layer whose entire job is looking up what already exists elsewhere. If a
tenth module needed the same graph of five services, that trade might flip — it hasn't
had to yet.

## A worked example: `conflicts/`

`src/modules/conflicts/` is small enough to read end to end in a few minutes and shows
the pattern every other module follows:

| File | Role |
| --- | --- |
| `conflict.types.ts` | The relationship-type vocabulary (`supersedes`/`refines`/`coexists`/...) and the app-facing DTOs. No Zod, no Prisma — just plain TypeScript types and the string-case mapping between them (`SUPERSEDES` in Postgres vs. `supersedes` over HTTP). |
| `conflict.schema.ts` | Zod schemas: what a valid LLM response looks like, what a valid HTTP response looks like. Reused for both request validation and OpenAPI generation — see [conventions.md](conventions.md#zod-is-the-single-source-of-truth). |
| `conflict-prompt.ts` | The literal prompt text sent to the LLM, and the function that fills in the two memories being compared. Kept separate from the service so the prompt can be read/edited without touching orchestration logic. |
| `conflict.analyzer.ts` | A thin wrapper: build the prompt, call `LLMProvider.generateStructured`, return the validated result. No decision-making — it doesn't decide whether to *trust* what the LLM said. |
| `conflict.repository.ts` | Raw persistence: create a `MemoryRelationship` row, flip a memory's status to `SUPERSEDED`. No judgment calls — if the service calls it, it happens. |
| `conflict.service.ts` | The actual decision-making: find candidate memories, ask the analyzer, then apply a confidence threshold, a direction check (only a newer memory can supersede an older one), and a check that the LLM didn't reference a memory it was never shown. Only what survives all three gets persisted. |

Read in that order — types → schema → prompt → analyzer → repository → service — and the
whole module makes sense without needing the route/controller files at all, because HTTP
never appears until the very last step. Every other module (`consolidation/`, `graph/`,
`reflection/`, `agent/`) is the same shape, scaled up or down depending on how much
decision-making it needs.

## The module map

| Module | Depends on | Notably does NOT contain |
| --- | --- | --- |
| `memories/` | `MemoryRepository`, `EmbeddingProvider` | Any LLM call — CRUD, search ranking, and lifecycle are all deterministic given their inputs |
| `memory-formation/` | `MemoryRepository`, `LLMProvider`, `EmbeddingProvider`, `ConflictService` | Ranking logic, lifecycle logic — it only extracts and persists |
| `embeddings/` | Nothing internal — this *is* the `EmbeddingProvider` abstraction | Any memory-specific logic |
| `conflicts/` | `MemoryRepository`, `LLMProvider`, `EmbeddingProvider` | Database writes outside its own relationship table + one status flip |
| `consolidation/` | `MemoryRepository`, `LLMProvider`, `EmbeddingProvider` | Anything conflict-specific — it doesn't call `ConflictService` |
| `graph/` | `MemoryRepository` only | Any LLM or embedding call at all — pure traversal over already-stored relationships |
| `reflection/` | `MemoryRepository`, `LLMProvider`, `EmbeddingProvider`, `GraphService` | A second copy of graph traversal — it calls `GraphService` for `includeGraph` mode |
| `agent/` | `MemorySearchService`, `MemoryFormationService`, `LLMProvider` | A second retrieval or extraction pipeline — see "Why no shared DI container" above for why it constructs its own copies instead of importing shared instances |
| `sdk/` | Nothing from `src/modules/` — it only knows the HTTP contract | Any direct database, LLM, or embedding access |
| `evaluation/` | Real services, wired the same way `agent.routes.ts` wires them, but with fakes | A live LLM/embedding call in the default `pnpm evaluate` path |

## Providers: the one seam that isn't a layer

`LLMProvider` and `EmbeddingProvider` are the only two interfaces this codebase depends
on for anything external. Every module that needs an LLM takes an `LLMProvider` in its
constructor — never a concrete `OpenAIProvider` — and every module that needs embeddings
takes an `EmbeddingProvider`. This buys two things: swapping the underlying model/vendor
touches exactly one file (`openai-provider.ts` or `openai-embedding.provider.ts`), and
every test in the suite runs against `FakeLLMProvider`/`FakeEmbeddingProvider` instead of
a real, paid, non-deterministic API. See [testing.md](testing.md) for how the fakes work
and why they're deterministic enough to assert real behavior against.
