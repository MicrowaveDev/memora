import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma, resetDb } from '../setup.js';
import { buildEvaluationService } from '../../src/evaluation/runner.js';
import { memoryEvaluationDataset } from '../../src/evaluation/datasets/memory-evaluation.js';

describe('Evaluation suite (Phase 8)', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDb();
  });

  it('runs the full dataset deterministically and meets the documented minimum thresholds', async () => {
    const evaluationService = await buildEvaluationService(prisma);
    const report = await evaluationService.run(memoryEvaluationDataset);

    expect(report.datasetSize).toEqual({
      memories: memoryEvaluationDataset.memories.length,
      queries: memoryEvaluationDataset.queries.length,
    });

    // Hybrid retrieval must clearly beat the keyword-only baseline — this is
    // the whole point of Phase 4's hybrid ranking (see README).
    expect(report.hybrid.summary.recallAt5).toBeGreaterThan(report.keywordBaseline.summary.recallAt5);
    expect(report.hybrid.summary.mrr).toBeGreaterThan(report.keywordBaseline.summary.mrr);

    // Documented minimums (see runner.ts) — a real regression should fail this.
    expect(report.hybrid.summary.recallAt5).toBeGreaterThanOrEqual(0.75);
    expect(report.hybrid.summary.hitRateAt5).toBeGreaterThanOrEqual(0.85);
    expect(report.hybrid.summary.mrr).toBeGreaterThanOrEqual(0.65);

    for (const check of [...report.lifecycle, ...report.conflictResolution, ...report.deduplication, ...report.falseMemory]) {
      expect(check.passed, `${check.name}: ${check.detail ?? ''}`).toBe(true);
    }
    for (const r of report.reflection) {
      expect(r.passed, `${r.name}: ${r.detail ?? ''}`).toBe(true);
    }
  });

  it('never lets an archived or superseded memory leak into the top 5 for any query', async () => {
    const evaluationService = await buildEvaluationService(prisma);
    const keyToId = await evaluationService.seedDataset(memoryEvaluationDataset);
    const hybrid = await evaluationService.evaluateHybridRetrieval(memoryEvaluationDataset, keyToId);

    const allLeaks = hybrid.perQuery.flatMap((q) => q.leakedExcludedKeys);
    expect(allLeaks).toEqual([]);
  });

  it('deduplicates a near-duplicate candidate within one extraction batch', async () => {
    const evaluationService = await buildEvaluationService(prisma);
    const [result] = await evaluationService.checkDeduplication();
    expect(result?.passed).toBe(true);
  });

  it('flips a genuinely newer, conflicting memory\'s target to SUPERSEDED', async () => {
    const evaluationService = await buildEvaluationService(prisma);
    const [result] = await evaluationService.checkSupersessionMechanism();
    expect(result?.passed).toBe(true);
  });

  it('rejects ungrounded reflections and accepts grounded ones', async () => {
    const evaluationService = await buildEvaluationService(prisma);
    const results = await evaluationService.checkReflectionGrounding();
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      expect(r.passed, `${r.name}: ${r.detail ?? ''}`).toBe(true);
    }
    expect(results.filter((r) => r.expectedOutcome === 'rejected').length).toBeGreaterThan(0);
    expect(results.filter((r) => r.expectedOutcome === 'grounded').length).toBeGreaterThan(0);
  });
});
