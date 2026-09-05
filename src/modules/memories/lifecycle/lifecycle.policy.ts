import type { ArchivePolicyConfig, LifecycleCandidate } from './lifecycle.types.js';

const MS_PER_DAY = 1000 * 60 * 60 * 24;

/** Represents usage, not truth: retrieval reinforces a memory because it was
 * used, not because using it proves it's correct. Clamped at maxStrength so
 * repeated access can't grow strength without bound. */
export function reinforceMemory(
  currentStrength: number,
  reinforcementAmount: number,
  maxStrength: number,
): number {
  return Math.min(maxStrength, currentStrength + reinforcementAmount);
}

/** A never-accessed memory has no lastAccessedAt — createdAt is its reference
 * point instead, so unused memories can still decay over time. */
export function getLifecycleReferenceDate(memory: {
  lastAccessedAt: Date | null;
  createdAt: Date;
}): Date {
  return memory.lastAccessedAt ?? memory.createdAt;
}

export function calculateMemoryAgeDays(referenceDate: Date, now: Date): number {
  return Math.max(0, (now.getTime() - referenceDate.getTime()) / MS_PER_DAY);
}

/**
 * Effective strength is always *derived*, never stored — the persisted
 * `strength` column only ever changes via reinforcement (an actual access
 * event). This is what makes lifecycle maintenance idempotent: running it
 * twice with no time progression recomputes the exact same effectiveStrength
 * both times, since nothing it depends on (strength, lastAccessedAt,
 * createdAt) was touched by the first run.
 */
export function calculateEffectiveStrength(
  strength: number,
  ageInDays: number,
  decayDays: number,
): number {
  return strength * Math.exp(-ageInDays / decayDays);
}

/** Importance protection is a hard override, not a weighted factor — a
 * sufficiently important memory is never auto-archived, regardless of how
 * weak or old it's become. */
export function shouldArchive(
  candidate: Pick<LifecycleCandidate, 'importance'>,
  effectiveStrength: number,
  ageInDays: number,
  config: ArchivePolicyConfig,
): boolean {
  if (candidate.importance >= config.importanceProtectionThreshold) {
    return false;
  }
  return (
    effectiveStrength < config.archiveStrengthThreshold && ageInDays > config.archiveAfterDays
  );
}
