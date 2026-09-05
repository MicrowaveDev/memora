import { describe, expect, it } from 'vitest';
import {
  calculateEffectiveStrength,
  calculateMemoryAgeDays,
  getLifecycleReferenceDate,
  reinforceMemory,
  shouldArchive,
} from '../../../src/modules/memories/lifecycle/lifecycle.policy.js';
import type { ArchivePolicyConfig } from '../../../src/modules/memories/lifecycle/lifecycle.types.js';

describe('reinforceMemory', () => {
  it('increases strength by the reinforcement amount', () => {
    expect(reinforceMemory(1.0, 0.05, 2.0)).toBeCloseTo(1.05, 10);
  });

  it('is cumulative across repeated calls', () => {
    let strength = 1.0;
    strength = reinforceMemory(strength, 0.05, 2.0);
    strength = reinforceMemory(strength, 0.05, 2.0);
    expect(strength).toBeCloseTo(1.1, 10);
  });

  it('clamps at maxStrength and never exceeds it', () => {
    expect(reinforceMemory(1.98, 0.05, 2.0)).toBe(2.0);
    expect(reinforceMemory(2.0, 0.05, 2.0)).toBe(2.0);
  });
});

describe('getLifecycleReferenceDate', () => {
  it('uses lastAccessedAt when the memory has been accessed', () => {
    const lastAccessedAt = new Date('2026-01-01T00:00:00Z');
    const createdAt = new Date('2025-01-01T00:00:00Z');
    expect(getLifecycleReferenceDate({ lastAccessedAt, createdAt })).toBe(lastAccessedAt);
  });

  it('falls back to createdAt for a never-accessed memory', () => {
    const createdAt = new Date('2025-01-01T00:00:00Z');
    expect(getLifecycleReferenceDate({ lastAccessedAt: null, createdAt })).toBe(createdAt);
  });
});

describe('calculateMemoryAgeDays', () => {
  it('returns 0 for the same instant', () => {
    const now = new Date('2026-01-01T00:00:00Z');
    expect(calculateMemoryAgeDays(now, now)).toBe(0);
  });

  it('returns the correct number of days for a past reference date', () => {
    const now = new Date('2026-01-31T00:00:00Z');
    const referenceDate = new Date('2026-01-01T00:00:00Z');
    expect(calculateMemoryAgeDays(referenceDate, now)).toBeCloseTo(30, 5);
  });

  it('never returns a negative age for a future reference date (clock skew)', () => {
    const now = new Date('2026-01-01T00:00:00Z');
    const future = new Date('2026-01-02T00:00:00Z');
    expect(calculateMemoryAgeDays(future, now)).toBe(0);
  });
});

describe('calculateEffectiveStrength', () => {
  it('is approximately the base strength at age 0', () => {
    expect(calculateEffectiveStrength(1.0, 0, 30)).toBeCloseTo(1.0, 10);
  });

  it('decays roughly to 1/e of base strength after one decay-constant period', () => {
    expect(calculateEffectiveStrength(1.0, 30, 30)).toBeCloseTo(Math.exp(-1), 10);
  });

  it('gives an older memory lower effective strength than a newer one of the same base strength', () => {
    const newer = calculateEffectiveStrength(1.0, 5, 30);
    const older = calculateEffectiveStrength(1.0, 100, 30);
    expect(newer).toBeGreaterThan(older);
  });

  it('scales linearly with base strength', () => {
    expect(calculateEffectiveStrength(2.0, 10, 30)).toBeCloseTo(
      2 * calculateEffectiveStrength(1.0, 10, 30),
      10,
    );
  });
});

describe('shouldArchive', () => {
  const config: ArchivePolicyConfig = {
    decayDays: 30,
    archiveAfterDays: 90,
    archiveStrengthThreshold: 0.25,
    importanceProtectionThreshold: 0.8,
  };

  it('archives when weak, old, and unimportant', () => {
    expect(shouldArchive({ importance: 0.3 }, 0.1, 200, config)).toBe(true);
  });

  it('does not archive when recent, even if weak and unimportant', () => {
    expect(shouldArchive({ importance: 0.3 }, 0.1, 10, config)).toBe(false);
  });

  it('does not archive when effective strength is still above the threshold', () => {
    expect(shouldArchive({ importance: 0.3 }, 0.9, 200, config)).toBe(false);
  });

  it('protects a highly important memory even if old and weak', () => {
    expect(shouldArchive({ importance: 0.95 }, 0.05, 500, config)).toBe(false);
  });

  it('protects a memory exactly at the protection threshold', () => {
    expect(shouldArchive({ importance: 0.8 }, 0.05, 500, config)).toBe(false);
  });
});
