# Conventions

These are the patterns that repeat across every module. Following them isn't
bureaucracy — it's what lets you open a module you've never seen and immediately know
where to look for a given piece of logic.

## Zod is the single source of truth

Every `*.schema.ts` file defines its Zod schemas once and gets three things from that one
definition: runtime request validation (via `fastify-type-provider-zod`), the OpenAPI
docs served at `/docs`, and the TypeScript type (`z.infer<typeof theSchema>`) used
everywhere else in that module. There is no hand-written interface sitting next to a Zod
schema describing the same shape — if you need the type, infer it from the schema. This
also means a schema change and a docs change can never drift apart, because they're the
same object.

The same mechanism validates the *other* direction too: raw LLM output is parsed against
a Zod schema (e.g. `conflictAnalysisResultSchema`, `reflectionLLMResultSchema`) before a
service ever trusts a single field of it. Malformed model output fails loudly and
immediately — it's never silently coerced or partially accepted.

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
`{ error: { code, message } }` at the right status code — no route or controller ever
writes its own error-response shape. Two existing base classes cover the common cases:
`NotFoundError(code, message)` for 404s, `ValidationError(message)` for 400s you can't
express in a Zod schema (e.g. a rule that depends on database state, like "must be
active"). Everything else — `ConflictAnalysisError`, `ReflectionSourceInvalidError`,
`AgentResponseFailedError`, and so on — is its own small class with a fixed status and
code, one per distinct failure mode a client might want to branch on. When you add a new
failure mode, add a new class next to the existing ones rather than reusing an existing
error with a different message — the machine-readable `code` is the actual contract,
the message is just for humans.

## Every module looks like this

```
src/modules/<name>/
├── <name>.types.ts       plain TS types, no Zod, no Prisma
├── <name>.schema.ts      Zod schemas (request/response/LLM-output validation)
├── <name>-prompt.ts      literal prompt text, if this module calls an LLM
├── <name>.analyzer.ts    thin LLM-calling wrapper, if applicable
├── <name>.repository.ts  the only file that imports Prisma
├── <name>.service.ts     business logic / orchestration
├── <name>.controller.ts  thin HTTP adapters, one method per route
└── <name>.routes.ts      registers routes, builds this module's dependency graph
```

Not every module needs every file — `graph/` has no prompt/analyzer because it never
calls an LLM; `embeddings/` has no controller/routes because it's a provider, not an
HTTP-facing module. But when a file *is* present, it plays the same role everywhere. See
[architecture.md](architecture.md#a-worked-example-conflicts) for a full worked example.

## Adding a new module

1. Copy the shape above from the module closest to what you're building (`conflicts/` for
   "compare something against existing memories with an LLM"; `graph/` for "pure
   traversal, no LLM"; `agent/` for "compose existing services into a new endpoint").
2. Write the `.types.ts` and `.schema.ts` first — decide what a valid request and a
   valid response look like before writing any logic.
3. Build the dependency graph in `.routes.ts` from `app.prisma` and whatever
   `LLMProvider`/`EmbeddingProvider` were passed into the plugin's options — don't reach
   for an instance built somewhere else (see [architecture.md](architecture.md#why-no-shared-di-container)
   for why).
4. Register the plugin in `src/app.ts`, passing whatever options its route file declares.
   Follow the existing prefix convention: memory-adjacent endpoints stay under
   `/api/v1/memories` even if they live in their own module directory.
5. Write integration tests before (or immediately after) the happy path — see
   [testing.md](testing.md) for the pattern.

## Don't build a second copy of something that already exists

Before writing a new repository method, check `MemoryRepository` — it already has
`findById`, `findByIds`, `findSimilarMemories`, `findKeywordCandidates`, and
`createWithEmbedding`, and every module that needs one of those reuses it rather than
re-querying. Before writing a new LLM client, check `LLMProvider` — there is exactly one
interface for calling an LLM in this codebase, and exactly one real implementation
(`OpenAIProvider`); a new module needing structured LLM output takes an `LLMProvider` in
its constructor, it does not construct a second provider. The same rule applies to
`EmbeddingProvider`. This is the single most common way a new feature accidentally makes
the codebase harder to reason about — a second, slightly-different way to do something
the first way already does.

## Money/state-changing operations validate before they spend

Any flow that calls an LLM or an embedding model *and* writes to the database (conflict
resolution, consolidation, reflection) validates everything it can up front, calls the
external providers next, and only then opens a transaction to write — never the other
way around. See the reflection trace in [request-lifecycle.md](request-lifecycle.md) for
a concrete example. If you're adding a flow like this, the ordering is: reject what you
already know is invalid → call the LLM → validate its output → call the embedding
provider → open the transaction → write. A failure at any step before the transaction
must leave the database exactly as it was.
