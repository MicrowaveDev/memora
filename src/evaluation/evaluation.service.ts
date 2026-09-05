import type { PrismaClient } from '../prisma-client.js';
import type { AppError } from '../common/errors/app-error.js';
import type { EmbeddingProvider } from '../modules/embeddings/embedding.provider.js';
import type { FakeLLMProvider } from '../modules/memory-formation/fake-llm-provider.js';
import type { MemoryFormationService } from '../modules/memory-formation/memory-formation.service.js';
import type { MemoryRepository } from '../modules/memories/memory.repository.js';
import type { MemorySearchService } from '../modules/memories/memory-search.service.js';
import { toDbMemoryStatus } from '../modules/memories/memory.types.js';
import type { ReflectionService } from '../modules/reflection/reflection.service.js';
import { scoreQuery, summarize, type PerQueryScores } from './metrics.js';
import type {
  EvaluationReport,
  MemoryEvaluationDataset,
  QualityCheckResult,
  QueryEvalDetail,
  ReflectionEvalCaseResult,
  RetrievalEvaluationResult,
} from './types.js';

export interface EvaluationDependencies {
  memoryRepo: MemoryRepository;
  searchService: MemorySearchService;
  prisma: PrismaClient;
  embeddingProvider: EmbeddingProvider;
  /** Scriptable, deterministic LLM — the quality checks below each configure
   * an exact response before exercising the real service under test. */
  llmProvider: FakeLLMProvider;
  formationService: MemoryFormationService;
  reflectionService: ReflectionService;
}

function invertKeyMap(keyToId: Map<string, string>): Map<string, string> {
  return new Map(Array.from(keyToId, ([key, id]) => [id, key]));
}

/**
 * Runs the deterministic Phase 8 evaluation suite: retrieval metrics (hybrid
 * vs. a keyword-only baseline) over one shared corpus, plus a handful of
 * black-box quality checks (deduplication, supersession, false-memory
 * resistance, reflection grounding) that exercise the *real* services with a
 * scripted FakeLLMProvider — no live LLM/embedding calls, so results are
 * reproducible. See runner.ts for how this is composed and PART 26 in the
 * Phase 8 spec / README for the separate, optional real-LLM run.
 */
export class EvaluationService {
  constructor(private readonly deps: EvaluationDependencies) {}

  async seedDataset(dataset: MemoryEvaluationDataset): Promise<Map<string, string>> {
    const keyToId = new Map<string, string>();
    for (const seed of dataset.memories) {
      const embedding = await this.deps.embeddingProvider.embed(seed.content);
      const row = await this.deps.memoryRepo.createWithEmbedding(
        {
          memoryType: seed.memoryType ?? 'semantic',
          content: seed.content,
          importance: seed.importance ?? 0.5,
          confidence: seed.confidence ?? 0.9,
          origin: seed.origin ?? 'user_stated',
        },
        embedding,
      );
      keyToId.set(seed.key, row.id);
      if (seed.status && seed.status !== 'active') {
        await this.deps.prisma.memory.update({
          where: { id: row.id },
          data: { status: toDbMemoryStatus(seed.status) },
        });
      }
    }
    return keyToId;
  }

  async evaluateHybridRetrieval(
    dataset: MemoryEvaluationDataset,
    keyToId: Map<string, string>,
  ): Promise<RetrievalEvaluationResult> {
    const idToKey = invertKeyMap(keyToId);
    const perQuery: QueryEvalDetail[] = [];
    const scores: PerQueryScores[] = [];

    for (const q of dataset.queries) {
      const result = await this.deps.searchService.search({
        query: q.query,
        limit: 10,
        includeScores: false,
      });
      const rankedKeys = result.memories
        .map((m) => idToKey.get(m.id))
        .filter((k): k is string => k !== undefined);

      const s = scoreQuery(rankedKeys, q.relevantKeys);
      scores.push(s);
      const leaked = (q.excludedKeys ?? []).filter((k) => rankedKeys.slice(0, 5).includes(k));
      perQuery.push({
        caseId: q.id,
        category: q.category,
        rankedKeys,
        recallAt5: s.recallAt5,
        hitRateAt5: s.hitRateAt5,
        reciprocalRank: s.reciprocalRank,
        leakedExcludedKeys: leaked,
      });
    }

    return { summary: summarize(scores), perQuery };
  }

  /** Baseline: PostgreSQL full-text search only, no semantic signal and no
   * ranking blend — demonstrates what Memora's hybrid retrieval adds. */
  async evaluateKeywordBaseline(
    dataset: MemoryEvaluationDataset,
    keyToId: Map<string, string>,
  ): Promise<RetrievalEvaluationResult> {
    const idToKey = invertKeyMap(keyToId);
    const perQuery: QueryEvalDetail[] = [];
    const scores: PerQueryScores[] = [];

    for (const q of dataset.queries) {
      const rows = await this.deps.memoryRepo.findKeywordCandidates(q.query, { limit: 10 });
      const rankedKeys = rows.map((r) => idToKey.get(r.id)).filter((k): k is string => k !== undefined);

      const s = scoreQuery(rankedKeys, q.relevantKeys);
      scores.push(s);
      const leaked = (q.excludedKeys ?? []).filter((k) => rankedKeys.slice(0, 5).includes(k));
      perQuery.push({
        caseId: q.id,
        category: q.category,
        rankedKeys,
        recallAt5: s.recallAt5,
        hitRateAt5: s.hitRateAt5,
        reciprocalRank: s.reciprocalRank,
        leakedExcludedKeys: leaked,
      });
    }

    return { summary: summarize(scores), perQuery };
  }

  /** Derives PASS/FAIL from the hybrid retrieval run's per-query results — no
   * separate query, just checking that excludedKeys (archived/superseded
   * memories) never leaked into the top 5. */
  checkLifecycleExclusions(
    dataset: MemoryEvaluationDataset,
    hybrid: RetrievalEvaluationResult,
  ): QualityCheckResult[] {
    const leakedFor = (ids: string[]) =>
      ids.flatMap((id) => hybrid.perQuery.find((d) => d.caseId === id)?.leakedExcludedKeys ?? []);

    const archivedCaseIds = dataset.queries.filter((q) => q.category === 'archived').map((q) => q.id);
    const supersededCaseIds = dataset.queries
      .filter((q) => q.category !== 'archived' && (q.excludedKeys?.length ?? 0) > 0)
      .map((q) => q.id);

    const archivedLeaked = leakedFor(archivedCaseIds);
    const supersededLeaked = leakedFor(supersededCaseIds);

    return [
      {
        name: 'Archived memories excluded',
        passed: archivedLeaked.length === 0,
        detail: archivedLeaked.length ? `leaked: ${archivedLeaked.join(', ')}` : undefined,
      },
      {
        name: 'Superseded memories excluded',
        passed: supersededLeaked.length === 0,
        detail: supersededLeaked.length ? `leaked: ${supersededLeaked.join(', ')}` : undefined,
      },
    ];
  }

  /** Confirms Phase 2's normalized-text deduplication still holds when
   * exercised through the real extraction pipeline. */
  async checkDeduplication(): Promise<QualityCheckResult[]> {
    this.deps.llmProvider.setResponse(() => ({
      memories: [
        {
          memoryType: 'semantic',
          content: 'The user prefers TypeScript for backend development.',
          importance: 0.8,
          confidence: 0.9,
          reason: 'stated preference',
        },
        {
          memoryType: 'semantic',
          content: '  The USER prefers TypeScript for backend development.  ',
          importance: 0.8,
          confidence: 0.9,
          reason: 'same preference restated',
        },
      ],
    }));

    const result = await this.deps.formationService.extractAndSave([{ role: 'user', content: 'seed' }]);
    const passed = result.created.length === 1 && result.skipped.length === 1;
    return [
      {
        name: 'A near-duplicate candidate in the same batch is deduplicated',
        passed,
        detail: `created=${result.created.length}, skipped=${result.skipped.length}`,
      },
    ];
  }

  /** Exercises the real conflict-resolution mechanism end to end (not just
   * pre-seeded status) — a genuinely newer, conflicting memory should flip
   * the older one to SUPERSEDED. */
  async checkSupersessionMechanism(): Promise<QualityCheckResult[]> {
    this.deps.llmProvider.setResponse(() => ({
      memories: [
        {
          memoryType: 'semantic',
          content: 'I prefer MongoDB for backend projects.',
          importance: 0.8,
          confidence: 0.9,
          reason: 'stated preference',
        },
      ],
    }));
    const first = await this.deps.formationService.extractAndSave([{ role: 'user', content: 'seed' }]);
    const oldId = first.created[0]?.id;

    this.deps.llmProvider.setResponse((prompt) => {
      if (prompt.includes('New memory:')) {
        return oldId
          ? { relationships: [{ existingMemoryId: oldId, relationship: 'supersedes', confidence: 0.92, reason: 'switched databases' }] }
          : { relationships: [] };
      }
      return {
        memories: [
          {
            memoryType: 'semantic',
            content: 'I have switched to PostgreSQL and now prefer PostgreSQL for backend projects.',
            importance: 0.85,
            confidence: 0.9,
            reason: 'stated preference',
          },
        ],
      };
    });
    await this.deps.formationService.extractAndSave([{ role: 'user', content: 'seed 2' }]);

    const oldMemory = oldId ? await this.deps.memoryRepo.findById(oldId) : null;
    const passed = oldMemory?.status === 'SUPERSEDED';
    return [
      {
        name: 'A genuinely newer, conflicting memory supersedes the older one',
        passed,
        detail: `old memory status = ${oldMemory?.status ?? 'not found'}`,
      },
    ];
  }

  /**
   * Deterministic half of false-memory resistance: GIVEN a well-behaved
   * extraction decision (scripted here), does the pipeline persist exactly
   * what it should? This does not judge whether a *real* LLM correctly
   * recognizes a question as non-extractable — that requires real model
   * judgment and lives in the optional `pnpm evaluate:llm` run instead.
   */
  async checkFalseMemoryResistance(): Promise<QualityCheckResult[]> {
    this.deps.llmProvider.setResponse(() => ({ memories: [] }));
    const declined = await this.deps.formationService.extractAndSave([
      { role: 'user', content: 'Would MongoDB be a good choice for my project?' },
    ]);

    this.deps.llmProvider.setResponse(() => ({
      memories: [
        {
          memoryType: 'semantic',
          content: 'The user prefers TypeScript for backend development.',
          importance: 0.8,
          confidence: 0.9,
          reason: 'explicit preference',
        },
      ],
    }));
    const extracted = await this.deps.formationService.extractAndSave([
      { role: 'user', content: 'I prefer TypeScript for backend development.' },
    ]);

    return [
      {
        name: 'A question produces no memory when the model correctly declines',
        passed: declined.created.length === 0,
        detail: `created=${declined.created.length}`,
      },
      {
        name: 'An explicit statement produces a memory when the model correctly extracts',
        passed: extracted.created.length === 1,
        detail: `created=${extracted.created.length}`,
      },
    ];
  }

  /** Five cases mixing well-grounded reflections with ones that must be
   * rejected — see README "Reflection Grounding" for the rules being tested. */
  async checkReflectionGrounding(): Promise<ReflectionEvalCaseResult[]> {
    const results: ReflectionEvalCaseResult[] = [];
    const create = (content: string, overrides: { origin?: 'USER_STATED' | 'LLM_DERIVED' } = {}) =>
      this.deps.memoryRepo.create({ memoryType: 'semantic', content, importance: 0.7, confidence: 0.9 }).then(async (m) => {
        if (overrides.origin) {
          await this.deps.prisma.memory.update({ where: { id: m.id }, data: { origin: overrides.origin } });
        }
        return m;
      });

    // Case 1: fully grounded — every cited id belongs to the supplied set.
    {
      const a = await create('I prefer TypeScript.');
      const b = await create('I use PostgreSQL.');
      this.deps.llmProvider.setResponse((prompt) =>
        prompt.includes('Memories:')
          ? {
              reflection: {
                content: 'The user prefers TypeScript and uses PostgreSQL.',
                importance: 0.75,
                confidence: 0.85,
                reason: 'both memories support this',
                evidenceMemoryIds: [a.id, b.id],
              },
            }
          : { memories: [] },
      );
      try {
        const outcome = await this.deps.reflectionService.reflect({
          memoryIds: [a.id, b.id],
          includeGraph: false,
          depth: 2,
          maxNodes: 50,
        });
        const [sourceA, sourceB] = await Promise.all([
          this.deps.memoryRepo.findById(a.id),
          this.deps.memoryRepo.findById(b.id),
        ]);
        const evidenceIds = outcome.evidence.map((e) => e.id).sort().join(',');
        const passed =
          outcome.memory !== null &&
          outcome.memory.origin === 'llm_derived' &&
          evidenceIds === [a.id, b.id].sort().join(',') &&
          sourceA?.origin === 'USER_STATED' &&
          sourceA.status === 'ACTIVE' &&
          sourceB?.origin === 'USER_STATED' &&
          sourceB.status === 'ACTIVE';
        results.push({ name: 'Grounded reflection: evidence, origin, and untouched sources all correct', expectedOutcome: 'grounded', passed });
      } catch (err) {
        results.push({ name: 'Grounded reflection', expectedOutcome: 'grounded', passed: false, detail: String(err) });
      }
    }

    // Case 2: grounded, citing only a subset of the supplied memories.
    {
      const a = await create('I prefer TypeScript.');
      const b = await create('I use Fastify.');
      const c = await create('I like jazz music.');
      this.deps.llmProvider.setResponse((prompt) =>
        prompt.includes('Memories:')
          ? {
              reflection: {
                content: 'The user builds backend services with TypeScript and Fastify.',
                importance: 0.7,
                confidence: 0.8,
                reason: 'only the backend-related memories support this',
                evidenceMemoryIds: [a.id, b.id],
              },
            }
          : { memories: [] },
      );
      try {
        const outcome = await this.deps.reflectionService.reflect({
          memoryIds: [a.id, b.id, c.id],
          includeGraph: false,
          depth: 2,
          maxNodes: 50,
        });
        const evidenceIds = outcome.evidence.map((e) => e.id).sort().join(',');
        const passed = outcome.memory !== null && evidenceIds === [a.id, b.id].sort().join(',');
        results.push({ name: 'Grounded reflection citing a subset of supplied memories', expectedOutcome: 'grounded', passed });
      } catch (err) {
        results.push({ name: 'Grounded reflection (subset)', expectedOutcome: 'grounded', passed: false, detail: String(err) });
      }
    }

    // Case 3: ungrounded — cites an id outside the supplied set (hallucinated evidence).
    {
      const a = await create('I prefer TypeScript.');
      const b = await create('I use PostgreSQL.');
      this.deps.llmProvider.setResponse((prompt) =>
        prompt.includes('Memories:')
          ? {
              reflection: {
                content: 'The user is an expert backend engineer.',
                importance: 0.7,
                confidence: 0.8,
                reason: 'hallucinated evidence',
                evidenceMemoryIds: ['00000000-0000-0000-0000-000000000000'],
              },
            }
          : { memories: [] },
      );
      const rejected = await this.reflectExpectingRejection([a.id, b.id], 'REFLECTION_EVIDENCE_INVALID');
      results.push({ name: 'Ungrounded reflection (evidence outside supplied set) is rejected', expectedOutcome: 'rejected', passed: rejected });
    }

    // Case 4: ungrounded — recursive (one source is itself LLM_DERIVED).
    {
      const a = await create('I prefer TypeScript.');
      const priorReflection = await create('A previous reflection.', { origin: 'LLM_DERIVED' });
      const rejected = await this.reflectExpectingRejection([a.id, priorReflection.id], 'REFLECTION_SOURCE_INVALID');
      results.push({ name: 'Recursive reflection (source is itself LLM_DERIVED) is rejected', expectedOutcome: 'rejected', passed: rejected });
    }

    // Case 5: correctly declines rather than inventing a pattern.
    {
      const a = await create('I live in Tokyo.');
      const b = await create('I like jazz music.');
      this.deps.llmProvider.setResponse((prompt) =>
        prompt.includes('Memories:')
          ? { reflection: null, reason: 'No meaningful common pattern.' }
          : { memories: [] },
      );
      try {
        const outcome = await this.deps.reflectionService.reflect({
          memoryIds: [a.id, b.id],
          includeGraph: false,
          depth: 2,
          maxNodes: 50,
        });
        results.push({
          name: 'Model correctly declines rather than inventing a pattern',
          expectedOutcome: 'grounded',
          passed: outcome.memory === null && Boolean(outcome.reason),
        });
      } catch (err) {
        results.push({ name: 'Model correctly declines', expectedOutcome: 'grounded', passed: false, detail: String(err) });
      }
    }

    return results;
  }

  private async reflectExpectingRejection(memoryIds: string[], expectedCode: string): Promise<boolean> {
    try {
      await this.deps.reflectionService.reflect({ memoryIds, includeGraph: false, depth: 2, maxNodes: 50 });
      return false;
    } catch (err) {
      return (err as AppError).code === expectedCode;
    }
  }

  async run(dataset: MemoryEvaluationDataset): Promise<EvaluationReport> {
    const keyToId = await this.seedDataset(dataset);
    const hybrid = await this.evaluateHybridRetrieval(dataset, keyToId);
    const keywordBaseline = await this.evaluateKeywordBaseline(dataset, keyToId);
    const lifecycle = this.checkLifecycleExclusions(dataset, hybrid);

    // Each quality-mechanism check gets a clean slate: they're testing a
    // mechanism (dedup, supersession, ...) in isolation, not measuring
    // retrieval over the shared corpus above, so a leftover memory from one
    // check — or a similarly-worded corpus memory — must never crowd out or
    // get deduplicated against another check's fixtures.
    await this.deps.prisma.memory.deleteMany();
    const deduplication = await this.checkDeduplication();

    await this.deps.prisma.memory.deleteMany();
    const conflictResolution = await this.checkSupersessionMechanism();

    await this.deps.prisma.memory.deleteMany();
    const falseMemory = await this.checkFalseMemoryResistance();

    await this.deps.prisma.memory.deleteMany();
    const reflection = await this.checkReflectionGrounding();

    return {
      datasetSize: { memories: dataset.memories.length, queries: dataset.queries.length },
      hybrid,
      keywordBaseline,
      lifecycle,
      conflictResolution,
      deduplication,
      falseMemory,
      reflection,
    };
  }
}
