# Glossary

Terms that show up constantly and are easy to conflate. Each links to where the full
explanation lives.

## Memory type vs. status

Two independent axes — a memory has exactly one value on each, and they answer different
questions:

| Axis | Values | Question it answers |
| --- | --- | --- |
| **`memoryType`** | `semantic`, `episodic`, `procedural` | What *kind* of thing is this — a fact/preference, something that happened, or a rule? |
| **`status`** | `active`, `archived`, `superseded` | Is this currently searchable, and if not, why? |

See [data-model.md](data-model.md) for the full field reference.

## `archived` vs. `superseded`

Both remove a memory from search. The difference is *why*, and it matters for whether the
content is still considered true:

| Status | Why it happened | Still true? |
| --- | --- | --- |
| `archived` | Faded from disuse (old + weak + unimportant), or archived by consolidation | Not necessarily false — just no longer actively useful |
| `superseded` | Another memory explicitly replaced it | No — contradicted by newer information |

Neither ever deletes the row — both exclude the memory from search while leaving it in the
database. (There's no public un-archive endpoint; Memora's only surface is the proxy. The row
is preserved for provenance and for any out-of-band inspection you do against Postgres.)

## `importance` vs. `confidence` vs. `strength`

| Field | Set by | Changes after creation? | Answers |
| --- | --- | --- | --- |
| `importance` | Extraction LLM | No | How significant is this, intrinsically? |
| `confidence` | Extraction LLM | No | How certain are we this is true? |
| `strength` | Actual recall, over time | Yes — reinforced by recall, decays with disuse | How actively has this been used? |

A memory can be high-importance-low-strength (a critical preference stated once, never
recalled since) or low-importance-high-strength (a minor detail that keeps coming up).
`strength` deliberately never influences ranking — see the top-level README's "Retrieval"
section for why that would create a feedback loop.

## `similarity` vs. `score`

When the engine ranks a search result, `similarity` is the *raw* pgvector cosine similarity —
one signal, 0-1, ignoring everything else. `score` is the *final* blended ranking value —
semantic similarity, keyword match, importance, confidence, and recency, weighted and summed.
Sorting is always by `score`. The ranker can emit a per-signal breakdown of what produced a
given `score` (used in tests and the evaluation suite).

## The relationship types

All live in one table (`MemoryRelationship`) — see [data-model.md](data-model.md) for the
full field reference and the "source is always newer" direction convention.

| Type | Meaning |
| --- | --- |
| `supersedes` | The source memory replaces the target; the target becomes `superseded` |
| `refines` | The source adds detail to the target; the target stays `active` |
| `coexists` | Both are true at the same time; the target stays `active` |
| `consolidates` | The source is a merge of the target(s); the target(s) become `archived` |

## Conflict resolution vs. consolidation

Easy to blur together — both read multiple memories and involve an LLM, but they differ:

| | Conflict resolution | Consolidation |
| --- | --- | --- |
| Trigger | Automatic, when a new memory is formed | Opt-in maintenance cron (off by default) |
| What it produces | A relationship between two existing memories | One new memory + provenance relationships |
| Effect on sources | One may become `superseded` | All become `archived` |

## Recall / Precision / Hit Rate / MRR

Retrieval-evaluation terms — see the top-level README's "Evaluation" section for the formulas
and measured numbers. Short version: Recall@K asks "did we find everything relevant, within
the top K?"; Precision@K asks "of what we returned, how much was actually relevant?"; Hit
Rate@K asks the coarser "did we find *at least one* right answer?"; MRR asks "how high did we
rank the *first* right answer?"

## Provider

A narrow interface (`LLMProvider`, `EmbeddingProvider`) a service depends on instead of a
concrete implementation, so the real OpenAI-backed implementation and a deterministic fake are
interchangeable. See
[architecture.md](architecture.md#providers-the-one-seam-that-isnt-a-layer). Distinct from the
per-request key your *client* forwards for the completion itself, which Memora passes straight
to the upstream provider and never stores.
