# Request lifecycle: four traces

The best way to actually understand this codebase is to follow one request through every
file it touches. These four traces cover the range from simplest to most involved.

## 1. `POST /api/v1/memories/search` — the simplest full round trip

```
memory.routes.ts        registers the route, attaches searchMemoriesSchema (Zod)
  ↓
memory.controller.ts    search() — one line: calls searchService.search(req.body)
  ↓
memory-search.service.ts  MemorySearchService.search()
  ├─ embeddingProvider.embed(query)                 → a vector
  ├─ memoryRepo.findSimilarMemories(vector)          → semantic candidates (raw SQL, pgvector)
  ├─ memoryRepo.findKeywordCandidates(query)          → keyword candidates (raw SQL, tsvector)
  ├─ mergeCandidates(...)                            → one array, deduped by id
  ├─ rankMemories(...)                               → scored + sorted (pure function, no I/O)
  ├─ lifecycleService.recordAccessAndReinforce(...)  → side effect on what's actually returned
  └─ returns { query, memories }
  ↓
back through controller → Fastify serializes against the response Zod schema
```

Two things worth noticing here: the two database queries (semantic, keyword) run in
parallel and each return *full rows*, not ids — there's no third query that fetches
memories by id afterward (see [architecture.md](architecture.md) on avoiding N+1).
And `rankMemories` in the middle is a pure function — no repository, no provider, nothing
async — which is why it has plain unit tests with zero setup (see
[testing.md](testing.md)).

## 2. `POST /api/v1/memory/extract-and-save` — one endpoint, two modules

```
memory-formation.routes.ts   registers the route
  ↓
memory-formation.controller.ts   extractAndSave()
  ↓
memory-formation.service.ts   MemoryFormationService.extractAndSave()
  ├─ extractor.extract(conversation)         → MemoryExtractor calls the LLM,
  │                                             returns Zod-validated candidates
  ├─ per candidate: normalize + check duplicates
  │     (in-batch, via a Set; against the DB, via memoryService.listMemories)
  ├─ embedCandidates(survivors)               → one batched embedding call for
  │                                             everything that survived dedup
  ├─ per survivor: memoryService.createMemoryWithEmbedding(...)
  │     then: conflictService.analyzeAndPersist(newMemory, itsEmbedding)
  │       (this is where a second module enters — conflict resolution
  │        runs automatically after every accepted memory)
  └─ returns { created, skipped }
```

The conflict-analysis call is wrapped in its own `try`/`catch` inside the loop: if it
throws, the error is logged and swallowed, and the memory that was just created stays
created. This is deliberate and asymmetric with the embedding step just above it — an
embedding failure *does* abort that memory's creation (a memory nobody can find via search
is a real bug), but a conflict-analysis failure doesn't (a memory with an undetected
relationship is a missed nice-to-have, not broken data). See
`memory-formation.service.ts` for exactly where this branches.

## 3. `POST /api/v1/memories/reflect` — validate before you spend money, spend money before you write

```
reflection.routes.ts → reflection.controller.ts → reflection.service.ts
  ReflectionService.reflect()
  ├─ (if includeGraph) graphService.getGraph(seed, depth, maxNodes)
  │     → expand to a bounded set of ACTIVE, USER_STATED candidate memories
  ├─ memoryRepo.findByIds(sourceIds)
  ├─ reject if any source is not ACTIVE               (before any LLM call)
  ├─ reject if any source is LLM_DERIVED               (before any LLM call —
  │                                                      this is the no-recursive-
  │                                                      reflection rule)
  ├─ analyzer.analyze(sources)                         → the LLM call — can now be
  │                                                      trusted to have run against
  │                                                      a genuinely valid input set
  ├─ if the model declined: return { memory: null, reason }, nothing written
  ├─ verify every evidenceMemoryId ⊆ the supplied sources  (still before any write —
  │                                                          this is what stops a
  │                                                          hallucinated id from
  │                                                          ever reaching the DB)
  ├─ embeddingProvider.embed(reflectionContent)         → still before any write
  └─ reflectionRepo.persistReflection(...)              → the ONLY step that writes:
        one transaction, creates the memory (origin=LLM_DERIVED) +
        one DERIVED_FROM relationship per cited evidence id
```

The ordering here is the whole point of the module: every check that can reject the
request runs *before* the two expensive/external calls (the LLM, the embedding model),
and both of those run *before* the one transaction that actually writes anything. A
failure at any step before the transaction leaves the database completely untouched —
there's no code path that partially writes a reflection. `consolidation.service.ts`
follows the identical shape for the same reason.

## 4. `POST /api/v1/agent/chat` — composition, not a new pipeline

```
agent.routes.ts     constructs its OWN MemorySearchService and MemoryFormationService —
                    see architecture.md on why this isn't shared with the other route
                    plugins that also construct one
  ↓
agent.controller.ts → agent.service.ts
  AgentService.chat(message, debug)
  ├─ recall(message)                    → calls the SAME MemorySearchService.search()
  │                                        used by POST /memories/search. Wrapped in
  │                                        try/catch: on failure, returns [] instead
  │                                        of throwing — the turn continues without
  │                                        long-term memory rather than failing outright
  ├─ buildAgentPrompt(message, recalled)  → agent.prompt.ts labels each memory
  │                                        USER-STATED or DERIVED REFLECTION
  ├─ llmProvider.generateStructured(prompt, agentResponseLLMSchema)
  │     → NOT wrapped in a silent fallback: failure here throws
  │       AgentResponseFailedError, a real 502. There's nothing useful
  │       to return if the model itself fails.
  ├─ formMemories(message, responseText)  → calls the SAME
  │                                        MemoryFormationService.extractAndSave()
  │                                        used by POST /memory/extract-and-save,
  │                                        with this turn's exchange as its
  │                                        "conversation." Wrapped in try/catch:
  │                                        failure here is logged and swallowed —
  │                                        the response the caller already
  │                                        received is unaffected
  └─ returns { response, memoriesUsed, debug? }
```

Nothing here is agent-specific except the prompt builder and the three try/catch
boundaries around it. The recall step and the memory-formation step are the *exact same
service methods* wired for the plain memory API — this is what "the agent is just another
caller" (see the top-level README's architecture diagram) means concretely: if you fix a
bug in `MemorySearchService.search()`, the agent gets the fix for free, because it isn't
running a copy.
