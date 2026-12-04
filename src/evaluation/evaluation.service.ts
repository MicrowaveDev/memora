import type { PrismaClient } from '../prisma-client.js';
import type { EmbeddingProvider } from '../modules/embeddings/embedding.provider.js';
import type { FakeLLMProvider } from '../modules/memory-formation/fake-llm-provider.js';
import type { MemoryFormationService } from '../modules/memory-formation/memory-formation.service.js';
import type { MemoryRepository } from '../modules/memories/memory.repository.js';
import type { MemorySearchService } from '../modules/memories/memory-search.service.js';
import { toDbMemoryStatus } from '../modules/memories/memory.types.js';
import { scoreQuery, summarize, type PerQueryScores } from './metrics.js';
import type {
  EvaluationReport,
  MemoryEvaluationDataset,
  QualityCheckResult,
  QueryEvalDetail,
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

    return {
      datasetSize: { memories: dataset.memories.length, queries: dataset.queries.length },
      hybrid,
      keywordBaseline,
      lifecycle,
      conflictResolution,
      deduplication,
      falseMemory,
    };
  }
}
