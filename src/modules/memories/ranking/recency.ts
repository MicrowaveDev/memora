const MS_PER_DAY = 1000 * 60 * 60 * 24;

/**
 * Ranking signal only — NOT memory lifecycle decay (that's Phase 5). A newer
 * memory simply scores higher as one input among several; nothing is ever
 * forgotten, archived, or removed based on this value.
 */
export function calculateRecencyScore(createdAt: Date, now: Date, decayDays: number): number {
  const ageInDays = Math.max(0, (now.getTime() - createdAt.getTime()) / MS_PER_DAY);
  return Math.exp(-ageInDays / decayDays);
}
