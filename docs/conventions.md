# Conventions

These are the patterns that repeat across the engine modules. Following them isn't
bureaucracy — it's what lets you open a module you've never seen and immediately know where
to look for a given piece of logic.

## Zod validates two boundaries

Zod isn't used to generate an API here (the proxy forwards requests verbatim and has no body
schema, on purpose — nothing may be stripped from a completion request). It guards two trust
boundaries instead:

- **Raw LLM output.** Every structured LLM call parses its response against a Zod schema
  (`extractionResultSchema`, `conflictAnalysisResultSchema`, `consolidationLLMResultSchema`,
  and the proxy's `summarySchema`) before a service trusts a single field. Malformed model
  output fails loudly and immediately — never silently coerced or partially accepted. This is
  the `LLMProvider.generateStructured(prompt, schema)` contract: give it a schema, get back a
  validated value or an error.
- **Any request body Memora does parse itself.** The proxy validates only the minimum it
  needs (that `messages` is an array) before forwarding; everything else is the upstream
  provider's contract, not Memora's.

Where you need a TypeScript type for a validated shape, infer it from the schema
(`z.infer<typeof theSchema>`) rather than hand-writing an interface next to it.

## Errors are typed, not stringly-checked

Every domain error is a subclass of `AppError` (`src/common/errors/app-error.ts`):

```ts
export class SomeError extends AppError {
  constructor() {
    super(statusCode, 'MACHINE_READABLE_CODE', 'Human-readable message.');
  }
}
```

`app.ts`'s single global error handler catches `AppError` and turns it into
`{ error: { code, message } }` at the right status code — no code writes its own
error-response shape. Two base classes cover the common cases: `NotFoundError(code, message)`
for 404s and `ValidationError(message)` for 400s you can't express in a schema (a rule that
depends on database state). Everything else — `ConflictAnalysisError`,
`ConsolidationFailedError`, `EmbeddingGenerationError`, `VectorSearchError`, and so on — is
its own small class with a fixed status and code, one per distinct failure mode. When you add
a failure mode, add a class next to the existing ones rather than reusing one with a different
message — the machine-readable `code` is the contract, the message is just for humans.

(Note: inside the proxy's request path, most of these never reach the error handler — recall
and summarization failures are caught and downgraded to "answer with less memory," and the
background save swallows its own errors. The typed errors matter for the maintenance crons
and the engine's own tests.)

## What an engine module looks like

```
src/modules/<name>/
├── <name>.types.ts       plain TS types + DB-case mapping, no Zod, no Prisma
├── <name>.schema.ts      Zod schemas — mainly for validating LLM output
├── <name>-prompt.ts      literal prompt text, if this module calls an LLM
├── <name>.analyzer.ts    thin LLM-calling wrapper, if applicable
├── <name>.repository.ts  the only file that imports Prisma
└── <name>.service.ts     business logic / orchestration
```

Not every module needs every file — `embeddings/` is just the provider; `conversation/` is a
single prompt file. Engine modules have **no controller or routes** — they're called in
process by the proxy, so HTTP never appears in them. The one module that does speak HTTP,
`proxy/`, adds a `controller` (forwarding + streaming relay) and a pure `transform` file on
top of the same service/repository shape. See
[architecture.md](architecture.md#a-worked-example-conflicts) for a full worked example.

## Extending the engine

1. Copy the shape above from the module closest to what you're building (`conflicts/` for
   "compare something against existing memories with an LLM"; `consolidation/` for "merge
   memories, write transactionally").
2. Write `.types.ts` and `.schema.ts` first — decide what a valid LLM response and a valid
   result look like before writing logic.
3. Construct the service in `proxy.routes.ts` (the composition root) from `app.prisma` and
   the `LLMProvider`/`EmbeddingProvider` already passed into the plugin — don't reach for an
   instance built somewhere else (see
   [architecture.md](architecture.md#why-no-shared-di-container)). If the feature is a
   scheduled job rather than part of a request, add a script under `scripts/` and a
   `package.json` entry instead, following `scripts/lifecycle-maintenance.ts`.
4. Add unit tests for any pure logic and an evaluation check for engine behavior — see
   [testing.md](testing.md).

Resist adding a new HTTP endpoint. Memora's entire external surface is the OpenAI-compatible
proxy plus health checks; a new capability should be something the proxy does automatically
or a cron you run, not a route callers have to learn.

Owner-requested local exception: dedicated `INTERVIEW_MODE=true` exposes the single prepared-material
search route instead of the learning proxy. It reuses existing search/repository/provider code;
see [interview-service.md](interview-service.md). This is not a general CRUD API.

## Don't build a second copy of something that already exists

Before writing a new repository method, check `MemoryRepository` — it already has `findById`,
`findByIds`, `findSimilarMemories`, `findSimilarToMemory`, `findKeywordCandidates`, and
`createWithEmbedding`, and every module that needs one reuses it rather than re-querying.
Before writing a new LLM client, check `LLMProvider` — there is exactly one interface for
calling an LLM, and exactly one real implementation (`OpenAIProvider`); a module needing
structured LLM output takes an `LLMProvider` in its constructor, it does not construct a
second provider. The same rule applies to `EmbeddingProvider`. This is the single most common
way a new feature accidentally makes the codebase harder to reason about.

## Money/state-changing operations validate before they spend

Any flow that calls an LLM or an embedding model *and* writes to the database (conflict
resolution, consolidation) validates everything it can up front, calls the external providers
next, and only then opens a transaction to write — never the other way around. The ordering
is: reject what you already know is invalid → call the LLM → validate its output → call the
embedding provider → open the transaction → write. A failure at any step before the
transaction must leave the database exactly as it was. See the conflict-resolution trace in
[request-lifecycle.md](request-lifecycle.md) for a concrete example.
