# Independent review: materials library plan

## Scope

The owner requested a plan reviewed for lack of overengineering and ease of use. Reviewer `review_memora_plan` independently inspected the plan and relevant Memora/Pika source. No files, real material or secrets were modified/read; no provider, application or deployment was run for the review.

## Initial verdict and corrections

Initial verdict: **revise on four narrow details; architecture is proportionate and feasible**.

| Finding | Verified basis | Disposition |
| --- | --- | --- |
| Transaction read-then-write could lose concurrent changes; stale revision conflicts with lost-reply no-op | PostgreSQL transaction alone does not make an unconditional update a revision CAS | Require conditional UPDATE/DELETE or row lock, unique-key create protection and exact same-payload/fingerprint unchanged success |
| Text hash alone cannot authorize vector reuse/no-op | Existing schema fixes vector(1536); embedding provider/model is external configuration | Persist/check model + dimensions + serialization fingerprint; refuse mismatch and require explicit reindex/calibration |
| Search service truncates results before returning | MemorySearchService.search uses `slice(input.limit)` | Return bounded candidate union through existing service, apply semantic cutoff, then final top-three; corpus remains filtered before SQL limits |
| Disconnect may occur after successful commit | HTTP reply delivery is not atomic with database commit | Guarantee preservation only before commit; resolve unknown outcome via get/same-payload retry, with no distributed framework |

Coordinator also incorporated optional usability clarifications: exact paginated reader DTO, explicit get/put wrapper contract, and authored keyword filters separate from PostgreSQL lexical search. Added a real mixed-corpus relevance check before Pika changes, and explicit rejection of remote HTTP before sending tokens.

## Scope retained

One Document with canonical source JSON; existing Memory-derived vectors; synchronous bounded update; one CLI; one read-only website; viewer cookie plus two static bearer secrets. No block table, background queue, persistent indexing-jobs UI, SPA requirement, dynamic RBAC, taxonomy/classifier, cache or audio changes. Hosting destination and small auth/Markdown dependency choices stay explicit implementation/deployment prerequisites.

Second-pass verdict: **ready, no remaining mandatory findings**. Reviewer confirmed the conditional-write/same-payload semantics, embedding fingerprint, correct candidate/cutoff/top-three order, post-commit unknown-outcome recovery, reader DTO and agent round-trip. The added detail was judged proportional; no generic framework, queue, second ranker or audio change is required. This review evaluates design, not actual runtime usability, security, retrieval accuracy or latency.
