import type { KeywordCandidateRow, MemoryRow, MemorySearchRow } from '../memory.types.js';
import type { RankingCandidate } from './ranking.types.js';

function rowFields(row: MemoryRow): Omit<RankingCandidate, 'semanticSimilarity' | 'normalizedKeywordScore'> {
  return {
    id: row.id,
    memoryType: row.memoryType,
    content: row.content,
    importance: row.importance,
    confidence: row.confidence,
    metadata: row.metadata,
    accessCount: row.accessCount,
    lastAccessedAt: row.lastAccessedAt,
    strength: row.strength,
    status: row.status,
    origin: row.origin,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Min-max normalizes a set of raw scores to 0-1, relative to each other — not
 * to any fixed scale, since ts_rank's range depends on the query/corpus. */
export function normalizeMinMax(values: number[]): number[] {
  if (values.length === 0) {
    return [];
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (max === min) {
    return values.map(() => (max > 0 ? 1 : 0));
  }
  return values.map((value) => (value - min) / (max - min));
}

/** Merges semantic + keyword candidate rows by memory id — each memory appears
 * once in the result, carrying whichever signal(s) matched it (0 for the other). */
export function mergeCandidates(
  semanticRows: MemorySearchRow[],
  keywordRows: KeywordCandidateRow[],
): RankingCandidate[] {
  const byId = new Map<string, RankingCandidate>();

  for (const row of semanticRows) {
    byId.set(row.id, {
      ...rowFields(row),
      semanticSimilarity: row.similarity,
      normalizedKeywordScore: 0,
    });
  }

  const normalizedKeywordScores = normalizeMinMax(keywordRows.map((row) => row.keywordScore));

  keywordRows.forEach((row, index) => {
    const normalized = normalizedKeywordScores[index] as number;
    const existing = byId.get(row.id);
    if (existing) {
      existing.normalizedKeywordScore = normalized;
    } else {
      byId.set(row.id, {
        ...rowFields(row),
        semanticSimilarity: 0,
        normalizedKeywordScore: normalized,
      });
    }
  });

  return Array.from(byId.values());
}
