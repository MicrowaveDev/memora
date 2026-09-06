# Glossary

Terms that show up constantly and are easy to conflate. Each links to where the full
explanation lives.

## Memory type vs. origin vs. status

Three completely independent axes — a memory has exactly one value on each, and they
answer different questions:

| Axis | Values | Question it answers |
| --- | --- | --- |
| **`memoryType`** | `semantic`, `episodic`, `procedural` | What *kind* of thing is this — a fact/preference, something that happened, or a rule? |
| **`origin`** | `user_stated`, `llm_derived` | Where did this come from — did the user say it, or did the system infer it? |
| **`status`** | `active`, `archived`, `superseded` | Is this currently searchable, and if not, why? |

A memory can be any combination — a `semantic`, `llm_derived`, `active` memory (a live
reflection) is completely ordinary. See [data-model.md](data-model.md) for the full field
reference.

## `archived` vs. `superseded`

Both remove a memory from search. The difference is *why*, and it matters for whether the
content is still considered true:

| Status | Why it happened | Still true? |
| --- | --- | --- |
| `archived` | Faded from disuse (old + weak + unimportant), or a manual/consolidation archive | Not necessarily false — just no longer actively useful |
| `superseded` | Another memory explicitly replaced it | No — contradicted by newer information |

Both are reversible (`POST /memories/:id/restore`) and both are inspectable
(`?status=archived` / `?status=superseded`) — neither ever deletes the row.

## `importance` vs. `confidence` vs. `strength`

| Field | Set by | Changes after creation? | Answers |
| --- | --- | --- | --- |
| `importance` | Extraction LLM | No | How significant is this, intrinsically? |
| `confidence` | Extraction LLM | No | How certain are we this is true? |
| `strength` | Actual retrieval, over time | Yes — reinforced by search, decays with disuse | How actively has this been used? |

A memory can be high-importance-low-strength (a critical preference stated once, never
retrieved since) or low-importance-high-strength (a minor detail that keeps coming up).
`strength` deliberately never influences ranking — see the top-level README's "Retrieval"
section for why that would create a feedback loop.

## `similarity` vs. `score`

In a search result, `similarity` is the *raw* pgvector cosine similarity — one signal,
0-1, ignoring everything else. `score` is the *final* blended ranking value — semantic
similarity, keyword match, importance, confidence, and recency, weighted and summed.
Sorting is always by `score`; `similarity` is kept in the response mainly for
backward-compatible inspection. Pass `includeScores: true` to see every individual signal
that produced a given `score`.

## The relationship types

All five live in one table (`MemoryRelationship`) — see [data-model.md](data-model.md)
for the full field reference and the "source is always newer" direction convention.

| Type | Meaning |
| --- | --- |
| `supersedes` | The source memory replaces the target; the target becomes `superseded` |
| `refines` | The source adds detail to the target; the target stays `active` |
| `coexists` | Both are true at the same time; the target stays `active` |
| `consolidates` | The source is a merge of the target(s); the target(s) become `archived` |
| `derived_from` | The source is a reflection; the target is a piece of evidence it cites |

## Conflict resolution vs. consolidation vs. reflection

Easy to blur together — all three read multiple memories and involve an LLM, but they do
different things:

| | Conflict resolution | Consolidation | Reflection |
| --- | --- | --- | --- |
| Trigger | Automatic, on every new memory | Explicit, caller-chosen memory ids | Explicit, caller-chosen ids or one seed + graph expansion |
| What it produces | A relationship between two existing memories | One new memory + provenance relationships | One new memory + provenance relationships |
| Effect on sources | One may become `superseded` | All become `archived` | None — sources are untouched |
| Origin of what it creates | N/A (no new memory) | `user_stated` (still a fact, just merged) | `llm_derived` (an inference, never disguised as a fact) |

## Recall / Precision / Hit Rate / MRR

Retrieval-evaluation terms — see the top-level README's "Evaluation" section for the
formulas and actual measured numbers. Short version: Recall@K asks "did we find
everything relevant, within the top K?"; Precision@K asks "of what we returned, how much
was actually relevant?"; Hit Rate@K asks the coarser "did we find *at least one* right
answer?"; MRR asks "how high did we rank the *first* right answer?"

## Provider

Not a Memora-specific term, but used constantly: a narrow interface (`LLMProvider`,
`EmbeddingProvider`) a service depends on instead of a concrete implementation, so the
real OpenAI-backed implementation and a deterministic fake are interchangeable. See
[architecture.md](architecture.md#providers-the-one-seam-that-isnt-a-layer).
