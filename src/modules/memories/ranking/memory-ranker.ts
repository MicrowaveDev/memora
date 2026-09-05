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

/** Phase 7: a modest nudge (not a weighted signal — see ranking.types.ts) so a
 * USER_STATED memory wins a near-tie against an equally-relevant LLM_DERIVED
 * reflection, without meaningfully displacing a reflection that's genuinely
 * more relevant. Deliberately small and fixed rather than configurable — this
 * is a tie-breaker, not a ranking dimension. */
const LLM_DERIVED_SCORE_MULTIPLIER = 0.95;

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
    const rawScore = calculateFinalScore(breakdown, weights);
    return {
      candidate,
      score: candidate.origin === 'LLM_DERIVED' ? rawScore * LLM_DERIVED_SCORE_MULTIPLIER : rawScore,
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
