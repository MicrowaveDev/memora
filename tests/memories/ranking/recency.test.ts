import { describe, expect, it } from 'vitest';
import { calculateRecencyScore } from '../../../src/modules/memories/ranking/recency.js';

describe('calculateRecencyScore', () => {
  const now = new Date('2026-01-31T00:00:00Z');

  it('gives a just-created memory a score at (or extremely close to) 1', () => {
    expect(calculateRecencyScore(now, now, 30)).toBeCloseTo(1, 10);
  });

  it('scores a newer memory higher than an older one', () => {
    const recent = new Date('2026-01-30T00:00:00Z');
    const old = new Date('2025-01-01T00:00:00Z');
    expect(calculateRecencyScore(recent, now, 30)).toBeGreaterThan(calculateRecencyScore(old, now, 30));
  });

  it('decays roughly to 1/e after one decay-constant period', () => {
    const decayDays = 30;
    const createdAt = new Date(now.getTime() - decayDays * 24 * 60 * 60 * 1000);
    expect(calculateRecencyScore(createdAt, now, decayDays)).toBeCloseTo(Math.exp(-1), 10);
  });

  it('never goes negative for a createdAt in the future (clock skew)', () => {
    const future = new Date(now.getTime() + 1000 * 60 * 60);
    expect(calculateRecencyScore(future, now, 30)).toBeCloseTo(1, 10);
  });

  it('is bounded within (0, 1]', () => {
    const veryOld = new Date('2000-01-01T00:00:00Z');
    const score = calculateRecencyScore(veryOld, now, 30);
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThanOrEqual(1);
  });
});
