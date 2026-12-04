# Testing

```bash
pnpm test        # run once
pnpm test:watch  # watch mode
```

The suite is two kinds of test: **pure unit tests** that run with nothing external at all,
and the **evaluation suite** that runs the real memory engine against a real PostgreSQL
database with deterministic fakes. There is no mocked Prisma anywhere.

## Pure unit tests (no HTTP, no database, no fakes)

Anything that's a pure function is tested as one, directly — construct inputs by hand, assert
exact outputs, no setup beyond the function call:

- **Ranking** — `rankMemories` / `calculateFinalScore` (`src/modules/memories/ranking/`).
- **Lifecycle policy** — `reinforceMemory`, `calculateEffectiveStrength`, `shouldArchive`
  (`src/modules/memories/lifecycle/lifecycle.policy.ts`).
- **Consolidation grouping** — `buildConsolidationGroup`
  (`src/modules/consolidation/consolidation.grouping.ts`), the over-merge safeguard that
  caps group size and skips already-merged memories.
- **Evaluation metrics** — `recallAtK`, `precisionAtK`, `hitRateAtK`, `reciprocalRank`
  (`src/evaluation/metrics.ts`).
- **Proxy transforms** — `splitLeadingSystem`, `buildMemoryContent`, `isUserTurn`,
  `extractAssistantText`, `parseSseContent` (`src/modules/proxy/proxy.transform.ts`), the
  inject/forward/relay logic kept free of Prisma and Fastify precisely so it's testable this
  way.

This is deliberate: a claim like "the ranking formula sums these five weighted signals
correctly," or "a non-user turn is forwarded untouched," should be provable without a database
or a running server. These are the fast majority of the suite.

## The evaluation suite is the engine's integration test

`tests/evaluation/` runs the exact same `EvaluationService` that `pnpm evaluate` runs, wired
by `src/evaluation/runner.ts` to a **real** PostgreSQL database (via `buildEvaluationService`)
and deterministic fake LLM/embedding providers. Against the fixed dataset
(`src/evaluation/datasets/memory-evaluation.ts`) it asserts the documented minimum retrieval
thresholds and every quality check: that a near-duplicate deduplicates within one batch, that
a genuinely newer conflicting memory flips the older one to `superseded`, and that
archived/superseded memories never leak into results. A real regression in retrieval quality
or in the conflict/deduplication mechanisms fails both `pnpm test` and `pnpm evaluate`.

Running it needs a Postgres (`docker compose up -d postgres`, then `pnpm prisma:deploy`).
`tests/setup.ts` exports `resetDb()` — `prisma.memory.deleteMany()` (cascades to
`memory_relationships` via the FK) plus `prisma.chatSession.deleteMany()` — called in a
`beforeEach`. `vitest.config.ts` sets `fileParallelism: false` because multiple files sharing
one real database and truncating it between tests would race if run in parallel.
`buildTestApp()` is also exported for anyone adding a proxy-level integration test with
Fastify's in-process `inject()`.

## Fakes, not mocks

Two deterministic fakes stand in for anything external, both living in `src/` (not `tests/`)
so both the test suite and the evaluation suite can import them:

- **`FakeEmbeddingProvider`** (`src/modules/embeddings/fake-embedding.provider.ts`) hashes
  each word of the input into one of N buckets (the "hashing trick"). It's not a random vector
  generator — texts that share vocabulary end up with genuinely higher cosine similarity than
  unrelated ones, which is what lets a check assert real ranking behavior ("a TypeScript memory
  outranks a hiking memory for a backend query") without a network call.
- **`FakeLLMProvider`** (`src/modules/memory-formation/fake-llm-provider.ts`) is configured
  with `setResponse((prompt) => ...)` — a function that receives the exact prompt text and
  returns what a real LLM would have. Since every module funnels through the *same*
  `LLMProvider` interface, one fake instance backs the whole run, and the response function
  dispatches on a marker string unique to each prompt:

  | Marker in the prompt | Module |
  | --- | --- |
  | `"Conversation:"` | memory formation (extraction) |
  | `"New memory:"` | conflict analysis |
  | `"Source memories:"` | consolidation |

  If you add a module that calls the LLM, give its prompt a distinctive, unique marker — it's
  the only thing that lets one shared fake answer different kinds of question in one run.

Neither fake is a "mock" asserting *how* it was called — they're real (if simplified)
implementations of the provider interfaces, exercised through the real code path. A failure
means the actual logic is wrong, not that a mock's expectation drifted.

## Write-after-LLM ordering is the atomicity guarantee

The flows that open a transaction after an LLM/embedding call (conflict resolution,
consolidation) are ordered so every external call succeeds *before* the one write — see
[conventions.md](conventions.md#moneystate-changing-operations-validate-before-they-spend).
That ordering is what makes a partial write impossible: a failure before the transaction
leaves the database exactly as it was. When you touch one of these flows, preserve the order,
and keep the pure pieces (like `buildConsolidationGroup`) pure so they stay unit-testable.
