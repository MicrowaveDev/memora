# Request lifecycle

There's one request that matters — a chat completion — and everything the memory engine does
hangs off it. This doc traces that request through every file it touches, then expands the
two engine flows it triggers (recall and save) on their own.

## The main trace: `POST /v1/chat/completions`

```
proxy.routes.ts        builds the dependency graph (search + formation + conflict + proxy
                       services) from app.prisma, registers the route — NO body schema, so
                       the request is forwarded verbatim and nothing gets stripped
  ↓
proxy.controller.ts    chatCompletions()
  ├─ validate: body.messages must be an array (else 400, OpenAI-shaped error)
  ├─ sessionId = req.headers['x-memora-session-id']        (undefined → passthrough mode)
  ├─ userTurn  = isUserTurn(messages)                      (last message is role "user")
  ├─ messages  = await service.prepare(sessionId, messages, userTurn)   ← memory injection
  ├─ fetch `${PROXY_UPSTREAM_BASE_URL}/chat/completions`
  │     with the caller's own Authorization header passed straight through
  ├─ relay the upstream response VERBATIM (status, content-type, body)
  │     └─ if body.stream: pipe the SSE through while buffering it to reconstruct
  │        the assistant text for the save (relayStream)
  └─ if upstream.ok && userTurn && sessionId:  service.persist(userText, assistantText)
                                               ← fire-and-forget, after the response is sent
```

Two things define the whole design here. First, **the response is never touched** — Memora
relays exactly what the provider returned, tool calls and all, which is why there's no body
schema on the route and why the controller forwards raw bytes rather than a parsed object.
Second, **the save happens after the response and can't affect it** — `persist` is not
awaited, so a failed extraction is a missed improvement, never a failed completion.

## Memory injection: `ProxyService.prepare`

```
proxy.service.ts   prepare(sessionId, messages, userTurn)
  ├─ no sessionId, or not a user turn?  →  return messages unchanged (pure passthrough)
  ├─ splitLeadingSystem(messages)        → keep the caller's own system prompt in front
  ├─ recallFacts(userText)               → hybrid search, top PROXY_RECALL_LIMIT memories
  │                                         (on failure: [] — answer with less memory, never throw)
  ├─ rollUpOlderTurns(sessionId, convo)  → fold turns past CONVERSATION_SUMMARY_TRIGGER_CHARS
  │                                         into a cached rolling summary; keep the last
  │                                         CONVERSATION_KEEP_RECENT_MESSAGES turns verbatim
  ├─ buildMemoryContent(facts, summary)  → one system message: "known facts" + "summary so far"
  └─ return [ ...callerSystem, memoryMessage, ...recentTurns ]
```

`rollUpOlderTurns` is the only stateful part. It reads the session's cached summary and
`summarizedCount` from `chat_sessions`, and only re-summarizes turns that have *newly*
overflowed past the kept-recent window — so each request summarizes at most the handful of
turns that just aged out, not the whole history. If the summarize call fails, it forwards the
full unshrunk history rather than dropping turns it hasn't actually summarized. It assumes an
append-only history per session id; see the `ponytail:` note in the file for the edited-
transcript caveat.

A non-user turn (the message right after a tool call) skips all of this and is forwarded
untouched — Memora never interferes mid-tool-loop.

## Recall: `MemorySearchService.search` (the simplest engine flow)

This is what `recallFacts` calls, and it's a clean, synchronous-looking pipeline:

```
memory-search.service.ts   search({ query, limit })
  ├─ embeddingProvider.embed(query)                 → a vector
  ├─ memoryRepo.findSimilarMemories(vector)          → semantic candidates (raw SQL, pgvector)
  ├─ memoryRepo.findKeywordCandidates(query)          → keyword candidates (raw SQL, tsvector)
  ├─ mergeCandidates(...)                            → one array, deduped by id
  ├─ rankMemories(...)                               → scored + sorted (pure function, no I/O)
  ├─ lifecycleService.recordAccessAndReinforce(...)  → reinforces the memories actually returned
  └─ returns { query, memories }
```

The two database queries (semantic, keyword) each return *full rows*, not ids — there's no
third query to fetch memories by id afterward. `rankMemories` in the middle is a pure
function with plain unit tests and zero setup (see [testing.md](testing.md)).

## Save: `MemoryFormationService.extractAndSave` (two modules, one call)

This is what `persist` calls, with the completed `[user, assistant]` exchange as its
"conversation":

```
memory-formation.service.ts   extractAndSave(conversation)
  ├─ extractor.extract(conversation)         → MemoryExtractor calls the LLM, returns
  │                                             Zod-validated candidate memories
  ├─ per candidate: normalize + dedup         (in-batch via a Set; against the DB via a lookup)
  ├─ embedCandidates(survivors)               → one batched embedding call for everything
  │                                             that survived dedup
  ├─ per survivor: memoryService.createMemoryWithEmbedding(...)
  │     then: conflictService.analyzeAndPersist(newMemory, itsEmbedding)
  │       ← a SECOND module: conflict resolution runs automatically after each accepted memory
  └─ returns { created, skipped }
```

The conflict-analysis call is wrapped in its own `try`/`catch` inside the loop: if it throws,
the error is logged and swallowed, and the just-created memory stays created. This is
deliberately asymmetric with the embedding step above it — an embedding failure *does* abort
that memory's creation (a memory nobody can find via search is a real bug), but a
conflict-analysis failure doesn't (a memory with an undetected relationship is a missed
nice-to-have, not broken data).

## Conflict resolution: validate before you write

`conflictService.analyzeAndPersist` follows the ordering every write-after-LLM flow in this
codebase uses — reject what's already invalid, call the LLM, validate its output, then (and
only then) write:

```
conflict.service.ts   analyzeAndPersist(newMemory, embedding)
  ├─ memoryRepo.findSimilarMemories(embedding)   → a few ACTIVE candidates (none → done)
  ├─ analyzer.analyze(newMemory, candidates)      → the LLM proposes supersedes/refines/coexists
  ├─ gate: confidence threshold
  │        direction check (only a newer memory supersedes an older one)
  │        hallucinated-id check (the LLM only referenced memories it was shown)
  └─ survives all three?  →  conflict.repository persists the relationship
        (+ flips the target to SUPERSEDED, only for SUPERSEDES)
```

`consolidation.service.ts` follows the identical shape — every external call succeeds before
the one transaction that writes, so a failure anywhere before it leaves the database exactly
as it was. See [conventions.md](conventions.md#moneystate-changing-operations-validate-before-they-spend).
