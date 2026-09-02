import { describe, expect, it } from 'vitest';
import { mergeCandidates, normalizeMinMax } from '../../../src/modules/memories/ranking/candidate-merge.js';
import type { KeywordCandidateRow, MemorySearchRow } from '../../../src/modules/memories/memory.types.js';

function row(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    memoryType: 'SEMANTIC',
    content: `content-${id}`,
    importance: 0.5,
    confidence: 0.5,
    metadata: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('normalizeMinMax', () => {
  it('maps the min to 0 and the max to 1', () => {
    expect(normalizeMinMax([1, 2, 3])).toEqual([0, 0.5, 1]);
  });

  it('returns an empty array for an empty input', () => {
    expect(normalizeMinMax([])).toEqual([]);
  });

  it('maps all-equal positive values to 1 (avoids divide-by-zero)', () => {
    expect(normalizeMinMax([0.4, 0.4, 0.4])).toEqual([1, 1, 1]);
  });

  it('maps all-zero values to 0', () => {
    expect(normalizeMinMax([0, 0])).toEqual([0, 0]);
  });
});

describe('mergeCandidates', () => {
  it('gives semantic-only candidates a zero keyword score', () => {
    const semantic: MemorySearchRow[] = [row('a', { similarity: 0.8 }) as MemorySearchRow];
    const merged = mergeCandidates(semantic, []);

    expect(merged).toHaveLength(1);
    expect(merged[0]?.semanticSimilarity).toBe(0.8);
    expect(merged[0]?.normalizedKeywordScore).toBe(0);
  });

  it('gives keyword-only candidates a zero semantic score', () => {
    const keyword: KeywordCandidateRow[] = [row('a', { keywordScore: 0.3 }) as KeywordCandidateRow];
    const merged = mergeCandidates([], keyword);

    expect(merged).toHaveLength(1);
    expect(merged[0]?.semanticSimilarity).toBe(0);
    expect(merged[0]?.normalizedKeywordScore).toBe(1); // sole keyword hit normalizes to 1
  });

  it('merges a candidate present in both lists into a single entry with both scores', () => {
    const semantic: MemorySearchRow[] = [row('a', { similarity: 0.7 }) as MemorySearchRow];
    const keyword: KeywordCandidateRow[] = [row('a', { keywordScore: 0.4 }) as KeywordCandidateRow];

    const merged = mergeCandidates(semantic, keyword);

    expect(merged).toHaveLength(1);
    expect(merged[0]?.id).toBe('a');
    expect(merged[0]?.semanticSimilarity).toBe(0.7);
    expect(merged[0]?.normalizedKeywordScore).toBe(1); // sole keyword hit normalizes to 1
  });

  it('never duplicates a candidate that appears in both lists', () => {
    const semantic: MemorySearchRow[] = [
      row('a', { similarity: 0.7 }) as MemorySearchRow,
      row('b', { similarity: 0.5 }) as MemorySearchRow,
    ];
    const keyword: KeywordCandidateRow[] = [row('a', { keywordScore: 0.4 }) as KeywordCandidateRow];

    const merged = mergeCandidates(semantic, keyword);
    const ids = merged.map((c) => c.id);

    expect(ids).toEqual(['a', 'b']);
  });

  it('normalizes keyword scores relative to the keyword result set, not a fixed scale', () => {
    const keyword: KeywordCandidateRow[] = [
      row('a', { keywordScore: 0.1 }) as KeywordCandidateRow,
      row('b', { keywordScore: 0.3 }) as KeywordCandidateRow,
    ];
    const merged = mergeCandidates([], keyword);

    const a = merged.find((c) => c.id === 'a');
    const b = merged.find((c) => c.id === 'b');
    expect(a?.normalizedKeywordScore).toBe(0);
    expect(b?.normalizedKeywordScore).toBe(1);
  });
});
