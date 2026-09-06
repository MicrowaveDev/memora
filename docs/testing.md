# Testing

```bash
pnpm test        # run once
pnpm test:watch  # watch mode
```

## Integration tests against a real database, not mocked Prisma

Almost every test in this suite calls `buildTestApp()` (from `tests/setup.ts`), which
builds the real Fastify app wired to a real PostgreSQL database, then drives it with
Fastify's `inject()` (an in-process HTTP call, no network) or, for the SDK tests, a real
`app.listen({ port: 0 })` on an ephemeral local port. There is no mocked Prisma client
anywhere. This is a deliberate trade: it makes tests slightly slower to write (you need a
running Postgres — `docker compose up -d postgres` then `pnpm prisma:deploy`) but means a
passing test suite actually proves the SQL is correct, not just that the code *calls*
Prisma with plausible-looking arguments.

`tests/setup.ts` exports `resetDb()`, which every test file calls in a `beforeEach` —
`prisma.memory.deleteMany()`, which cascades to `memory_relationships` via the foreign
key's `onDelete: Cascade`. `vitest.config.ts` sets `fileParallelism: false` for exactly
this reason: multiple test files sharing one real database and truncating it between
tests would race each other if run in parallel.

## Fakes, not mocks

Two deterministic fakes stand in for anything external, both living in `src/` (not
`tests/`) so both the test suite and the evaluation suite can import them:

- **`FakeEmbeddingProvider`** (`src/modules/embeddings/fake-embedding.provider.ts`) hashes
  each word of the input text into one of N buckets (the classic "hashing trick"). It's
  not a random vector generator — texts that share vocabulary end up with genuinely
  higher cosine similarity than unrelated ones, which is what lets a test assert real
  ranking behavior ("a TypeScript-related memory outranks a hiking memory for a backend
  query") without a network call or a real embedding model.
- **`FakeLLMProvider`** (`src/modules/memory-formation/fake-llm-provider.ts`) is
  configured per-test with `setResponse((prompt) => ...)` — a function that receives the
  exact prompt text and returns whatever the real LLM would have returned. Since every
  module funnels through the *same* `LLMProvider` interface, one fake instance backs the
  entire app in a given test, and the response function typically dispatches by looking
  for a marker string unique to each module's prompt:

  | Marker in the prompt | Module |
  | --- | --- |
  | `"Conversation:"` | memory formation (extraction) |
  | `"New memory:"` | conflict analysis |
  | `"Source memories:"` | consolidation |
  | `"Memories:"` | reflection |
  | `"User message:"` | the agent |

  If you add a new module that calls the LLM, give its prompt a similarly distinctive,
  unique marker string — it's the only thing that lets one shared fake correctly answer
  five different kinds of question in the same test run.

Neither fake is a "mock" in the sense of asserting *how* something was called — they're
real (if simplified) implementations of the provider interfaces, exercised through the
real code path. A test failure means the actual logic is wrong, not that a mock's
expectation drifted from reality.

## What has pure unit tests (no HTTP, no database, no fakes)

Anything that's a pure function gets tested as one, directly: `rankMemories` /
`calculateFinalScore` (`src/modules/memories/ranking/`), the lifecycle policy functions
(`reinforceMemory`, `calculateEffectiveStrength`, `shouldArchive` in
`src/modules/memories/lifecycle/lifecycle.policy.ts`), and the evaluation metrics
(`recallAtK`, `precisionAtK`, `hitRateAtK`, `reciprocalRank` in
`src/evaluation/metrics.ts`). These tests construct inputs by hand and assert exact
outputs — no setup beyond the function call itself. This is deliberate: a claim like "the
ranking formula sums these five weighted signals correctly" should be provable without a
database in the loop, and being able to prove it that directly is what makes it possible
to say "given these inputs, this is the score" with certainty — not something you can
claim about an LLM reranker.

## Atomicity tests for anything that writes after calling an LLM

Every flow that opens a transaction after an LLM/embedding call (conflict resolution,
consolidation, reflection) has explicit tests for both failure points: the LLM call
throwing, and the embedding call throwing *after* the LLM succeeded. Each asserts the
database is left in exactly its prior state — no new row, no side effect — proving there's
no code path that partially writes. See
[conventions.md](conventions.md#moneystate-changing-operations-validate-before-they-spend)
for why the production code is ordered to make this true, and any of
`tests/conflicts/conflict.test.ts`, `tests/consolidation/consolidation.test.ts`, or
`tests/reflection/reflection.test.ts` for the pattern.

## Graph tests use hand-built topologies, not the LLM

`tests/graph/graph.test.ts` inserts memories and relationships directly via Prisma (a
chain, a star, a cycle, two different relationship types on one pair) instead of going
through any extraction or conflict-analysis flow. Graph-traversal correctness needs
exact, deterministic edges to assert against — depth limits, node caps, cycle safety —
not realistic conversation content, so there's no reason to route it through an LLM at
all, fake or real.

## The evaluation suite is also a test suite

`tests/evaluation/` runs the exact same `EvaluationService` that `pnpm evaluate` runs,
against the real dataset (`src/evaluation/datasets/memory-evaluation.ts`), and asserts
the documented minimum thresholds plus every quality check passing. A real regression in
retrieval quality or in the conflict/reflection/deduplication mechanisms fails both `pnpm
test` and `pnpm evaluate` — see the top-level README's "Evaluation" section for what's
actually measured and why.
