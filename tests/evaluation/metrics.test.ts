import { describe, expect, it } from 'vitest';
import {
  hitRateAtK,
  mean,
  precisionAtK,
  recallAtK,
  reciprocalRank,
  scoreQuery,
  summarize,
} from '../../src/evaluation/metrics.js';

describe('recallAtK', () => {
  it('is 1 when every relevant memory appears in the top K', () => {
    expect(recallAtK(['a', 'b', 'c'], ['a', 'b'], 5)).toBe(1);
  });

  it('is a fraction when only some relevant memories appear in the top K', () => {
    expect(recallAtK(['a', 'x', 'y'], ['a', 'b'], 5)).toBe(0.5);
  });

  it('respects K — a relevant memory outside the top K does not count', () => {
    expect(recallAtK(['x', 'y', 'a'], ['a'], 2)).toBe(0);
  });

  it('is NaN when there are no relevant memories for this query', () => {
    expect(recallAtK(['a', 'b'], [], 5)).toBeNaN();
  });
});

describe('precisionAtK', () => {
  it('is the fraction of the top K that are relevant', () => {
    expect(precisionAtK(['a', 'x', 'y', 'z', 'w'], ['a'], 5)).toBeCloseTo(0.2, 10);
  });

  it('is 0 when nothing is returned', () => {
    expect(precisionAtK([], ['a'], 5)).toBe(0);
  });

  it('only looks at the top K, not the full ranked list', () => {
    expect(precisionAtK(['a', 'b'], ['a', 'b'], 1)).toBe(1);
  });
});

describe('hitRateAtK', () => {
  it('is 1 if at least one relevant memory is in the top K', () => {
    expect(hitRateAtK(['x', 'a', 'y'], ['a', 'b'], 5)).toBe(1);
  });

  it('is 0 if no relevant memory is in the top K', () => {
    expect(hitRateAtK(['x', 'y'], ['a'], 5)).toBe(0);
  });

  it('is NaN when there are no relevant memories for this query', () => {
    expect(hitRateAtK(['x'], [], 5)).toBeNaN();
  });
});

describe('reciprocalRank', () => {
  it('is 1 when the first result is relevant', () => {
    expect(reciprocalRank(['a', 'b'], ['a'])).toBe(1);
  });

  it('is 1/rank when the first relevant result is further down', () => {
    expect(reciprocalRank(['x', 'y', 'a'], ['a'])).toBeCloseTo(1 / 3, 10);
  });

  it('is 0 when no relevant result appears at all', () => {
    expect(reciprocalRank(['x', 'y'], ['a'])).toBe(0);
  });

  it('is NaN when there are no relevant memories for this query', () => {
    expect(reciprocalRank(['x'], [])).toBeNaN();
  });
});

describe('mean', () => {
  it('averages finite values', () => {
    expect(mean([1, 0, 0.5])).toBeCloseTo(0.5, 10);
  });

  it('excludes NaN values rather than treating them as 0', () => {
    expect(mean([1, NaN, 1])).toBe(1);
  });

  it('is 0 for an all-NaN or empty input', () => {
    expect(mean([NaN, NaN])).toBe(0);
    expect(mean([])).toBe(0);
  });
});

describe('scoreQuery + summarize', () => {
  it('aggregates per-query scores into a summary, excluding queries with no relevant memories', () => {
    const perfect = scoreQuery(['a', 'b'], ['a']); // hit at rank 1
    const miss = scoreQuery(['x', 'y'], ['a']); // never found
    const unrelated = scoreQuery(['x'], []); // no ground truth — excluded from the mean

    const summary = summarize([perfect, miss, unrelated]);
    expect(summary.count).toBe(2); // only the two queries with ground truth count
    expect(summary.recallAt1).toBeCloseTo(0.5, 10); // 1 (perfect) + 0 (miss), averaged
    expect(summary.mrr).toBeCloseTo(0.5, 10); // 1 (perfect) + 0 (miss), averaged
  });
});
