/**
 * Pure group selection for auto-consolidation: the seed plus up to
 * (maxGroupSize - 1) candidates not already merged this run. Candidates are
 * assumed pre-filtered to the high similarity threshold, so this only enforces
 * the size cap and the no-reprocess rule. Returns [] when fewer than 2 remain —
 * nothing to merge. The size cap is a core safeguard against collapsing many
 * memories into one. Kept dependency-free so it's unit-testable without a DB.
 */
export function buildConsolidationGroup(
  seedId: string,
  candidateIds: string[],
  maxGroupSize: number,
  processed: ReadonlySet<string>,
): string[] {
  const group = [seedId];
  for (const id of candidateIds) {
    if (group.length >= maxGroupSize) break;
    if (id === seedId || processed.has(id)) continue;
    group.push(id);
  }
  return group.length >= 2 ? group : [];
}
