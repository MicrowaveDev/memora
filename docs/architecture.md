# Architecture

## The shape

Memora is an OpenAI-compatible proxy with a memory engine behind it. There is exactly one
HTTP surface — `POST /v1/chat/completions`, in `src/modules/proxy/` — and the rest of
`src/modules/` is the engine the proxy calls **in process**, as plain function calls, never
over HTTP.

```
Client (any OpenAI SDK)
   │  base_url → Memora
   ↓
proxy.controller.ts   inject memory, forward upstream, relay the response verbatim
   ↓                     │
proxy.service.ts         │  (the "memory brain": recall + summarize + decide what to save)
   ├──────────────┬──────┴───────┬────────────────┐
   ↓              ↓              ↓                ↓
MemorySearch   MemoryFormation  Conflict        Conversation
Service        Service          Service         summary prompt
   └──────────────┴──────────────┴────────────────┘
                     ↓
         MemoryRepository → Prisma → PostgreSQL + pgvector
```

The engine modules don't know the proxy exists — they're the same services an in-process
memory library would expose. The proxy is just the one caller that happens to speak HTTP.

## The layers inside an engine module

Each engine module is a small stack of the same roles:

- **Service** (`*.service.ts`) — the business logic: validation that needs database state,
  orchestrating repository calls, calling an LLM or embedding provider, deciding what's an
  error and what isn't. This is where you'll spend most of your reading time.
- **Repository** (`*.repository.ts`) — the only place that imports Prisma or writes raw SQL.
  Every other layer is Prisma-agnostic; if the ORM ever changed, only repository files would.
- **Provider** — not a layer in any request path, but a narrow interface a service depends on
  instead of a concrete implementation: `LLMProvider` (one method,
  `generateStructured(prompt, zodSchema)`) and `EmbeddingProvider` (`embed`/`embedBatch`).
  Real implementations call OpenAI; deterministic fakes (`FakeLLMProvider`,
  `FakeEmbeddingProvider`) back every test and the evaluation suite. A service never knows or
  cares which one it got.

The proxy module adds two roles of its own: a **controller** (`proxy.controller.ts`) that
does the HTTP forwarding and streaming relay, and pure **transforms** (`proxy.transform.ts`)
— the message-splitting, memory-formatting, and SSE-parsing functions, kept free of Prisma
and Fastify so they're unit-testable in isolation. Its session state (the rolling summary
per `x-memora-session-id`) lives behind a tiny `proxy.repository.ts`.

Why this split: you can answer "is the ranking formula correct?" without a database, "does
the inject/forward logic work?" without a real LLM, and "does the whole pipeline work?" with
both cheaply faked — three narrow questions, each answerable independently. See
[testing.md](testing.md).

## Why no shared DI container

The proxy's route plugin (`proxy.routes.ts`) builds its **own** copy of every engine service
it needs, from `app.prisma` and the options passed into it — it does not receive pre-built
instances from anywhere. In one file you can see the entire dependency graph: the
`MemoryRepository`, the `MemorySearchService`, the `ConflictService`, the
`MemoryFormationService`, and the `ProxyService` that ties them together, each constructed
explicitly.

This is a deliberate trade against a shared container or singleton registry: every wiring
decision is visible in one place, and you never chase a service instance back through a
container to find out what it actually is. At this project's size — one composition root —
an explicit graph is smaller and clearer than an indirection layer whose entire job is
looking up what already exists. The evaluation suite (`src/evaluation/runner.ts`) is a second
composition root that wires the same services to fakes; keeping both explicit is what lets
the eval exercise the real engine without the proxy.

## A worked example: `conflicts/`

`src/modules/conflicts/` is small enough to read end to end in a few minutes and shows the
pattern every engine module follows. It has no controller or routes — like every engine
module, it's called in process, so HTTP never appears in it at all:

| File | Role |
| --- | --- |
| `conflict.types.ts` | The relationship-type vocabulary (`supersedes`/`refines`/`coexists`/...) and the app-facing DTOs. No Zod, no Prisma — just plain types and the string-case mapping between them (`SUPERSEDES` in Postgres vs. `supersedes` elsewhere). |
| `conflict.schema.ts` | Zod schemas: what a valid LLM response looks like, what a valid DTO looks like. The LLM-output schema is the important one — it validates the model before a single field is trusted. |
| `conflict-prompt.ts` | The literal prompt text and the function that fills in the two memories being compared. Kept separate from the service so the prompt can be read/edited without touching orchestration. |
| `conflict.analyzer.ts` | A thin wrapper: build the prompt, call `LLMProvider.generateStructured`, return the validated result. No decision-making — it doesn't decide whether to *trust* what the LLM said. |
| `conflict.repository.ts` | Raw persistence: create a `MemoryRelationship` row, flip a memory's status to `SUPERSEDED`. No judgment calls. |
| `conflict.service.ts` | The actual decision-making: find candidates, ask the analyzer, then apply a confidence threshold, a direction check (only a newer memory can supersede an older one), and a check that the LLM didn't reference an id it was never shown. Only what survives all three gets persisted. |

Read in that order — types → schema → prompt → analyzer → repository → service — and the
whole module makes sense. `consolidation/` is the same shape, scaled up.

## The module map

| Module | Depends on | Notably does NOT contain |
| --- | --- | --- |
| `proxy/` | `MemorySearchService`, `MemoryFormationService`, `LLMProvider`, the conversation summary prompt | A second memory system — it composes the existing engine; the completion itself is forwarded, not generated here |
| `memories/` | `MemoryRepository`, `EmbeddingProvider` | Any LLM call — persistence, search ranking, and lifecycle are all deterministic given their inputs |
| `memory-formation/` | `MemoryRepository`, `LLMProvider`, `EmbeddingProvider`, `ConflictService` | Ranking logic, lifecycle logic — it only extracts and persists |
| `embeddings/` | Nothing internal — this *is* the `EmbeddingProvider` abstraction | Any memory-specific logic |
| `conflicts/` | `MemoryRepository`, `LLMProvider`, `EmbeddingProvider` | Database writes outside its own relationship table + one status flip |
| `consolidation/` | `MemoryRepository`, `LLMProvider`, `EmbeddingProvider` | Anything conflict-specific — it doesn't call `ConflictService` |
| `conversation/` | Nothing — it's one file, the summary prompt + its Zod output schema | A service or repository; the proxy owns session summarization directly |
| `evaluation/` (in `src/evaluation/`) | Real services, wired like `proxy.routes.ts` wires them, but with fakes | A live LLM/embedding call in the default `pnpm evaluate` path |

## Providers: the one seam that isn't a layer

`LLMProvider` and `EmbeddingProvider` are the only two interfaces this codebase depends on
for anything external. Every module that needs an LLM takes an `LLMProvider` in its
constructor — never a concrete `OpenAIProvider` — and every module that needs embeddings
takes an `EmbeddingProvider`. This buys two things: swapping the underlying model/vendor
touches exactly one file (`openai-provider.ts` or `openai-embedding.provider.ts`), and every
test runs against the fakes instead of a real, paid, non-deterministic API. See
[testing.md](testing.md) for how the fakes work and why they're deterministic enough to
assert real behavior against.

(Note: the per-request key your *client* forwards for the actual completion is separate from
`LLM_API_KEY`. Memora reads it from the inbound `Authorization` header and passes it straight
to the upstream provider in `proxy.controller.ts`; it never reaches an `LLMProvider`.)
