import { calculateRecencyScore } from './recency.js';
import type {
  MemoryRankingFeatures,
  MemoryRankingWeights,
  RankedMemory,
  RankingCandidate,
} from './ranking.types.js';

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function calculateFinalScore(
  features: MemoryRankingFeatures,
  weights: MemoryRankingWeights,
): number {
  return (
    weights.semantic * features.semanticScore +
    weights.keyword * features.keywordScore +
    weights.importance * features.importanceScore +
    weights.confidence * features.confidenceScore +
    weights.recency * features.recencyScore
  );
}

/** Deterministic hybrid ranking: no LLM, no external reranker. Given the same
 * candidates, weights, and `now`, always produces the same order. */
export function rankMemories(
  candidates: RankingCandidate[],
  weights: MemoryRankingWeights,
  recencyDecayDays: number,
  now: Date = new Date(),
): RankedMemory[] {
  const ranked = candidates.map((candidate): RankedMemory => {
    const breakdown: MemoryRankingFeatures = {
      semanticScore: clamp01(candidate.semanticSimilarity),
      keywordScore: clamp01(candidate.normalizedKeywordScore),
      importanceScore: clamp01(candidate.importance),
      confidenceScore: clamp01(candidate.confidence),
      recencyScore: calculateRecencyScore(candidate.createdAt, now, recencyDecayDays),
    };
    return {
      candidate,
      score: calculateFinalScore(breakdown, weights),
      breakdown,
    };
  });

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.candidate.importance !== a.candidate.importance) {
      return b.candidate.importance - a.candidate.importance;
    }
    const createdAtDiff = b.candidate.createdAt.getTime() - a.candidate.createdAt.getTime();
    if (createdAtDiff !== 0) return createdAtDiff;
    return a.candidate.id.localeCompare(b.candidate.id);
  });

  return ranked;
}
