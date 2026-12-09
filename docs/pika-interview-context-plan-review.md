# Independent review: Pika interview context plan

## Scope and evidence

Owner requested independent review for simplicity, real feasibility and easy integration. Reviewer `review_memora_plan` read the plan and existing Memora/Pika source, without editing files, installing packages, using microphones or calling providers. Coordinator independently inspected the relevant source before accepting findings.

## Findings and disposition

| Finding | Evidence | Resolution |
| --- | --- | --- |
| Real embeddings were tested too late | Fake embeddings verify plumbing, not actual relevance or provider latency | Move real-model corpus/paraphrase/unrelated-query/20-lookup gate to end of Memora step, before Pika changes |
| Blended score cannot serve as relevance confidence | rankMemories adds importance, confidence and recency; mergeCandidates min-max normalizes keyword score | Reuse search/ranker, retrieve eight candidates, filter raw semantic similarity at a measured cutoff, then retain top three; this hypothesis needs real-model gate |
| Two 1,000-character parts plus labels exceed request limit | Complete search request maximum is 2,000 characters | Reserve 950 per part, fixed short labels, validate complete query; regression test |
| Proposed context accessor is unnecessary | IntelligenceManager.getContext already exposes finalized role-tagged items | Reuse accessor; no SessionTracker changes |
| Whole-database scan per query adds work without race guarantee | Separate scan and retrieval are not an atomic isolation boundary | Dedicated DB, import/startup purity checks, no proxy learning/maintenance; multicorpus/concurrent-writer guarantees explicitly out of scope |

Other conclusions: repository accepts transaction clients for atomic replacement; OpenAI embeddings need a separate credential and AbortSignal plumbing; existing Pika epoch/abort/deadline/readiness checks can encompass one lookup without native or Groq transport changes. One checkbox and optional warning field are justified; upload UI, discovery, caching, reranking and generic frameworks are unnecessary.

Coordinator revisions are in the plan. On a second read-only pass the reviewer confirmed **ready, with no remaining mandatory findings**: real-embedding gate before Pika, sequential implementation, eight candidates filtered by semantic similarity before top-three selection, complete query bound, existing context accessor, and database checks only at import/startup. Ready means the design can be implemented; relevance cutoff, provider/key availability and measured latency are still explicit gates. No implementation or actual-provider success is claimed.

## Subsequent owner revision

After this review, the owner replaced the proposed checkbox with a **Memora search endpoint** settings field. The plan was updated to store only the full URL (empty disables retrieval), validate it at save, use it exactly and cancel pending work on changes. Local deployment scope and other architecture remain the same. This is a coordinator-checked owner revision, not an additional independent-review claim. The earlier checkbox conclusion above records the design reviewed at that time.
