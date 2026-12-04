import { describe, expect, it } from 'vitest';
import { buildConsolidationGroup } from '../../src/modules/consolidation/consolidation.grouping.js';

describe('buildConsolidationGroup (over-merge safeguards)', () => {
  it('caps the group at maxGroupSize so clusters never collapse into one', () => {
    const group = buildConsolidationGroup('seed', ['a', 'b', 'c', 'd'], 3, new Set());
    expect(group).toEqual(['seed', 'a', 'b']); // seed + 2, not all 4
  });

  it('skips memories already merged earlier in the run', () => {
    const group = buildConsolidationGroup('seed', ['a', 'b'], 5, new Set(['a']));
    expect(group).toEqual(['seed', 'b']);
  });

  it('returns [] when nothing distinct is left to merge', () => {
    expect(buildConsolidationGroup('seed', [], 3, new Set())).toEqual([]);
    expect(buildConsolidationGroup('seed', ['seed'], 3, new Set())).toEqual([]);
    expect(buildConsolidationGroup('seed', ['a'], 3, new Set(['a']))).toEqual([]);
  });

  it('never includes the seed twice', () => {
    const group = buildConsolidationGroup('seed', ['seed', 'a'], 3, new Set());
    expect(group).toEqual(['seed', 'a']);
  });
});
