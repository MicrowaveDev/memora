import type { RetrievalMetricsSummary } from './types.js';

/**
 * Recall@K — of all memories that are actually relevant to this query, what
 * fraction appeared somewhere in the top K results?
 *
 *   Recall@K = |relevant ∩ top-K| / |relevant|
 */
export function recallAtK(rankedKeys: string[], relevantKeys: string[], k: number): number {
  if (relevantKeys.length === 0) return NaN;
  const topK = new Set(rankedKeys.slice(0, k));
  const found = relevantKeys.filter((key) => topK.has(key)).length;
  return found / relevantKeys.length;
}

/**
 * Precision@K — of the K results actually returned, what fraction were
 * relevant?
 *
 *   Precision@K = |relevant ∩ top-K| / K
 */
export function precisionAtK(rankedKeys: string[], relevantKeys: string[], k: number): number {
  const topK = rankedKeys.slice(0, k);
  if (topK.length === 0) return 0;
  const relevantSet = new Set(relevantKeys);
  const hits = topK.filter((key) => relevantSet.has(key)).length;
  return hits / topK.length;
}

/**
 * Hit Rate@K — did AT LEAST ONE relevant memory appear in the top K? (1 or 0
 * per query; distinct from Recall@K, which is a fraction when there are
 * multiple relevant memories for one query.)
 */
export function hitRateAtK(rankedKeys: string[], relevantKeys: string[], k: number): number {
  if (relevantKeys.length === 0) return NaN;
  const topK = new Set(rankedKeys.slice(0, k));
  return relevantKeys.some((key) => topK.has(key)) ? 1 : 0;
}

/**
 * Reciprocal Rank — 1 / (rank of the first relevant result), or 0 if no
 * relevant result appears at all. Mean Reciprocal Rank (MRR) is the mean of
 * this value across queries — it rewards ranking the right answer first, not
 * just eventually including it.
 */
export function reciprocalRank(rankedKeys: string[], relevantKeys: string[]): number {
  if (relevantKeys.length === 0) return NaN;
  const relevantSet = new Set(relevantKeys);
  const index = rankedKeys.findIndex((key) => relevantSet.has(key));
  return index === -1 ? 0 : 1 / (index + 1);
}

/** Mean of the finite values in `values` — NaN entries (queries with no
 * relevant memories, e.g. 'unrelated' category) are excluded rather than
 * treated as 0, since they're not a retrieval failure to average in. */
export function mean(values: number[]): number {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return 0;
  return finite.reduce((sum, v) => sum + v, 0) / finite.length;
}

export interface PerQueryScores {
  recallAt1: number;
  recallAt5: number;
  precisionAt5: number;
  hitRateAt5: number;
  reciprocalRank: number;
}

export function scoreQuery(rankedKeys: string[], relevantKeys: string[]): PerQueryScores {
  return {
    recallAt1: recallAtK(rankedKeys, relevantKeys, 1),
    recallAt5: recallAtK(rankedKeys, relevantKeys, 5),
    precisionAt5: precisionAtK(rankedKeys, relevantKeys, 5),
    hitRateAt5: hitRateAtK(rankedKeys, relevantKeys, 5),
    reciprocalRank: reciprocalRank(rankedKeys, relevantKeys),
  };
}

export function summarize(perQuery: PerQueryScores[]): RetrievalMetricsSummary {
  const withRelevance = perQuery.filter((q) => Number.isFinite(q.recallAt5));
  return {
    count: withRelevance.length,
    recallAt1: mean(perQuery.map((q) => q.recallAt1)),
    recallAt5: mean(perQuery.map((q) => q.recallAt5)),
    precisionAt5: mean(perQuery.map((q) => q.precisionAt5)),
    hitRateAt5: mean(perQuery.map((q) => q.hitRateAt5)),
    mrr: mean(perQuery.map((q) => q.reciprocalRank)),
  };
}
