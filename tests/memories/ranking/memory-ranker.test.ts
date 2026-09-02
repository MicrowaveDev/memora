import { describe, expect, it } from 'vitest';
import { calculateFinalScore, rankMemories } from '../../../src/modules/memories/ranking/memory-ranker.js';
import type {
  MemoryRankingWeights,
  RankingCandidate,
} from '../../../src/modules/memories/ranking/ranking.types.js';

const WEIGHTS: MemoryRankingWeights = {
  semantic: 0.4,
  keyword: 0.2,
  importance: 0.15,
  confidence: 0.15,
  recency: 0.1,
};

function candidate(overrides: Partial<RankingCandidate> = {}): RankingCandidate {
  return {
    id: '00000000-0000-0000-0000-000000000001',
    memoryType: 'SEMANTIC',
    content: 'placeholder',
    importance: 0.5,
    confidence: 0.5,
    metadata: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    semanticSimilarity: 0,
    normalizedKeywordScore: 0,
    ...overrides,
  };
}

describe('calculateFinalScore', () => {
  it('matches the documented worked example exactly', () => {
    // semantic=0.90, keyword=0.70, importance=0.80, confidence=0.95, recency=0.60
    // with the default weights (0.40/0.20/0.15/0.15/0.10)
    const score = calculateFinalScore(
      {
        semanticScore: 0.9,
        keywordScore: 0.7,
        importanceScore: 0.8,
        confidenceScore: 0.95,
        recencyScore: 0.6,
      },
      WEIGHTS,
    );

    const expected = 0.4 * 0.9 + 0.2 * 0.7 + 0.15 * 0.8 + 0.15 * 0.95 + 0.1 * 0.6;
    expect(score).toBeCloseTo(expected, 10);
    expect(score).toBeCloseTo(0.8225, 10);
  });

  it('is deterministic for the same inputs', () => {
    const features = {
      semanticScore: 0.3,
      keywordScore: 0.6,
      importanceScore: 0.9,
      confidenceScore: 0.2,
      recencyScore: 0.5,
    };
    expect(calculateFinalScore(features, WEIGHTS)).toBe(calculateFinalScore(features, WEIGHTS));
  });
});

describe('rankMemories', () => {
  const now = new Date('2026-01-01T00:00:00Z');

  it('sorts candidates by final score descending', () => {
    const strong = candidate({ id: 'a', semanticSimilarity: 0.9, importance: 0.9, confidence: 0.9 });
    const weak = candidate({ id: 'b', semanticSimilarity: 0.1, importance: 0.1, confidence: 0.1 });

    const ranked = rankMemories([weak, strong], WEIGHTS, 30, now);

    expect(ranked[0]?.candidate.id).toBe('a');
    expect(ranked[1]?.candidate.id).toBe('b');
    expect(ranked[0]!.score).toBeGreaterThan(ranked[1]!.score);
  });

  it('breaks ties by importance, then createdAt, then id (ascending)', () => {
    const older = candidate({
      id: 'b',
      importance: 0.5,
      createdAt: new Date('2025-01-01T00:00:00Z'),
    });
    const newer = candidate({
      id: 'a',
      importance: 0.5,
      createdAt: new Date('2025-06-01T00:00:00Z'),
    });
    // Identical everything except id -> exact score tie -> tie-break on id ascending.
    const sameEverything = candidate({
      id: 'c',
      importance: 0.5,
      createdAt: new Date('2025-06-01T00:00:00Z'),
    });

    const ranked = rankMemories([older, newer, sameEverything], WEIGHTS, 30, now);

    // newer and sameEverything have identical score+importance+createdAt -> id asc.
    expect(ranked[0]?.candidate.id).toBe('a');
    expect(ranked[1]?.candidate.id).toBe('c');
    expect(ranked[2]?.candidate.id).toBe('b');
  });

  it('produces a full breakdown per candidate', () => {
    const ranked = rankMemories(
      [candidate({ semanticSimilarity: 0.5, normalizedKeywordScore: 0.5, importance: 0.5, confidence: 0.5 })],
      WEIGHTS,
      30,
      now,
    );

    expect(ranked[0]!.breakdown).toMatchObject({
      semanticScore: 0.5,
      keywordScore: 0.5,
      importanceScore: 0.5,
      confidenceScore: 0.5,
    });
    expect(ranked[0]!.breakdown.recencyScore).toBeGreaterThan(0);
    expect(ranked[0]!.breakdown.recencyScore).toBeLessThanOrEqual(1);
  });

  it('clamps out-of-range signals into 0..1', () => {
    const ranked = rankMemories(
      [candidate({ semanticSimilarity: 1.5, normalizedKeywordScore: -0.5 })],
      WEIGHTS,
      30,
      now,
    );
    expect(ranked[0]!.breakdown.semanticScore).toBe(1);
    expect(ranked[0]!.breakdown.keywordScore).toBe(0);
  });
});
