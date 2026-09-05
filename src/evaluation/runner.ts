import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { loadEnv } from '../config/env.js';
import { PrismaClient } from '../prisma-client.js';
import { MemoryRepository } from '../modules/memories/memory.repository.js';
import { MemoryService } from '../modules/memories/memory.service.js';
import { MemorySearchService } from '../modules/memories/memory-search.service.js';
import { LifecycleService } from '../modules/memories/lifecycle/lifecycle.service.js';
import { lifecycleConfigFromEnv } from '../modules/memories/lifecycle/lifecycle.config.js';
import { rankingWeightsFromEnv } from '../modules/memories/ranking/ranking.config.js';
import { ConflictAnalyzer } from '../modules/conflicts/conflict.analyzer.js';
import { ConflictRepository } from '../modules/conflicts/conflict.repository.js';
import { ConflictService } from '../modules/conflicts/conflict.service.js';
import { MemoryExtractor } from '../modules/memory-formation/memory-extractor.js';
import { MemoryFormationService } from '../modules/memory-formation/memory-formation.service.js';
import { FakeLLMProvider } from '../modules/memory-formation/fake-llm-provider.js';
import { FakeEmbeddingProvider } from '../modules/embeddings/fake-embedding.provider.js';
import { GraphRepository } from '../modules/graph/graph.repository.js';
import { GraphService } from '../modules/graph/graph.service.js';
import { ReflectionAnalyzer } from '../modules/reflection/reflection.analyzer.js';
import { ReflectionRepository } from '../modules/reflection/reflection.repository.js';
import { ReflectionService } from '../modules/reflection/reflection.service.js';
import { EvaluationService } from './evaluation.service.js';
import { memoryEvaluationDataset } from './datasets/memory-evaluation.js';
import type { EvaluationReport, RetrievalMetricsSummary } from './types.js';

const EMBEDDING_DIMENSIONS = 1536;

/** Minimum acceptable scores for the current dataset — tuned to the actual
 * numbers this suite produces (see README "Evaluation"), not aspirational
 * targets. `pnpm evaluate` fails the build if a change regresses below these. */
const MIN_HYBRID_RECALL_AT_5 = 0.75;
const MIN_HYBRID_HIT_RATE_AT_5 = 0.85;
const MIN_HYBRID_MRR = 0.65;

/** Builds the exact same service graph the route plugins use, but wired to
 * fakes — this is the "composition root" for the deterministic evaluation
 * run, mirroring app.ts/agent.routes.ts rather than introducing a container. */
export async function buildEvaluationService(prisma: PrismaClient): Promise<EvaluationService> {
  const env = loadEnv();
  const memoryRepo = new MemoryRepository(prisma);
  const lifecycleService = new LifecycleService(memoryRepo, lifecycleConfigFromEnv(env));
  const embeddingProvider = new FakeEmbeddingProvider(EMBEDDING_DIMENSIONS);
  const llmProvider = new FakeLLMProvider();

  const searchService = new MemorySearchService(
    memoryRepo,
    embeddingProvider,
    EMBEDDING_DIMENSIONS,
    rankingWeightsFromEnv(env),
    env.MEMORY_CANDIDATE_LIMIT,
    env.MEMORY_RECENCY_DECAY_DAYS,
    lifecycleService,
  );

  const conflictService = new ConflictService(
    memoryRepo,
    new ConflictRepository(prisma),
    new ConflictAnalyzer(llmProvider),
    embeddingProvider,
    EMBEDDING_DIMENSIONS,
    env.MEMORY_CONFLICT_CANDIDATE_LIMIT,
    env.MEMORY_CONFLICT_CONFIDENCE_THRESHOLD,
  );
  const formationService = new MemoryFormationService(
    new MemoryExtractor(llmProvider),
    new MemoryService(memoryRepo),
    embeddingProvider,
    EMBEDDING_DIMENSIONS,
    conflictService,
  );

  const graphService = new GraphService(memoryRepo, new GraphRepository(prisma));
  const reflectionService = new ReflectionService(
    memoryRepo,
    new ReflectionRepository(prisma),
    new ReflectionAnalyzer(llmProvider),
    embeddingProvider,
    EMBEDDING_DIMENSIONS,
    graphService,
  );

  return new EvaluationService({
    memoryRepo,
    searchService,
    prisma,
    embeddingProvider,
    llmProvider,
    formationService,
    reflectionService,
  });
}

function fmt(n: number): string {
  return n.toFixed(2);
}

function printRetrievalTable(hybrid: RetrievalMetricsSummary, keyword: RetrievalMetricsSummary): void {
  console.log('                 Recall@1   Recall@5   Precision@5   HitRate@5   MRR');
  console.log(
    `Keyword Only       ${fmt(keyword.recallAt1)}       ${fmt(keyword.recallAt5)}       ${fmt(keyword.precisionAt5)}          ${fmt(keyword.hitRateAt5)}        ${fmt(keyword.mrr)}`,
  );
  console.log(
    `Memora Hybrid      ${fmt(hybrid.recallAt1)}       ${fmt(hybrid.recallAt5)}       ${fmt(hybrid.precisionAt5)}          ${fmt(hybrid.hitRateAt5)}        ${fmt(hybrid.mrr)}`,
  );
}

function printChecks(title: string, checks: Array<{ name: string; passed: boolean; detail?: string }>): void {
  console.log(`\n${title}`);
  console.log('-'.repeat(title.length));
  for (const check of checks) {
    const status = check.passed ? 'PASS' : 'FAIL';
    const detail = check.passed ? '' : check.detail ? ` (${check.detail})` : '';
    console.log(`${check.name}: ${status}${detail}`);
  }
}

export function printReport(report: EvaluationReport): boolean {
  console.log('Memora Evaluation');
  console.log('=================\n');
  console.log(`Dataset: ${report.datasetSize.memories} memories, ${report.datasetSize.queries} queries\n`);

  console.log('Retrieval (Hybrid vs. Keyword-only baseline)');
  console.log('---------------------------------------------');
  printRetrievalTable(report.hybrid.summary, report.keywordBaseline.summary);

  printChecks('Lifecycle', report.lifecycle);
  printChecks('Conflict Resolution', report.conflictResolution);
  printChecks('Deduplication', report.deduplication);
  printChecks('False-Memory Resistance (deterministic pipeline check only — see PART 26 for real-LLM judgment)', report.falseMemory);

  const groundedCases = report.reflection.filter((r) => r.expectedOutcome === 'grounded');
  const rejectedCases = report.reflection.filter((r) => r.expectedOutcome === 'rejected');
  console.log('\nReflection');
  console.log('----------');
  console.log(
    `Grounded/declined-correctly reflections: ${groundedCases.filter((r) => r.passed).length}/${groundedCases.length}`,
  );
  console.log(
    `Ungrounded reflections correctly rejected: ${rejectedCases.filter((r) => r.passed).length}/${rejectedCases.length}`,
  );
  for (const r of report.reflection) {
    if (!r.passed) {
      console.log(`  FAIL: ${r.name}${r.detail ? ` (${r.detail})` : ''}`);
    }
  }

  const allChecks = [
    ...report.lifecycle,
    ...report.conflictResolution,
    ...report.deduplication,
    ...report.falseMemory,
  ];
  const booleanChecksPassed = allChecks.every((c) => c.passed);
  const reflectionPassed = report.reflection.every((r) => r.passed);
  const retrievalPassed =
    report.hybrid.summary.recallAt5 >= MIN_HYBRID_RECALL_AT_5 &&
    report.hybrid.summary.hitRateAt5 >= MIN_HYBRID_HIT_RATE_AT_5 &&
    report.hybrid.summary.mrr >= MIN_HYBRID_MRR;

  console.log('\nOverall');
  console.log('-------');
  console.log(`Retrieval thresholds met: ${retrievalPassed ? 'PASS' : 'FAIL'}`);
  console.log(`All quality checks passed: ${booleanChecksPassed ? 'PASS' : 'FAIL'}`);
  console.log(`All reflection cases behaved correctly: ${reflectionPassed ? 'PASS' : 'FAIL'}`);

  return booleanChecksPassed && reflectionPassed && retrievalPassed;
}

async function main(): Promise<void> {
  const env = loadEnv();
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL }) });

  console.log(
    'NOTE: this clears the "memories" table and seeds a fixed evaluation dataset.\n' +
      'Run this against a dedicated/test database, not one with real data you want to keep.\n',
  );
  await prisma.memory.deleteMany();

  const evaluationService = await buildEvaluationService(prisma);
  const report = await evaluationService.run(memoryEvaluationDataset);
  const passed = printReport(report);

  await prisma.$disconnect();
  process.exit(passed ? 0 : 1);
}

// Only run when this file is the actual entrypoint (`pnpm evaluate`), not
// when evaluation.service.ts's tests import from this module's neighbors.
if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error('Evaluation failed:', err);
    process.exit(1);
  });
}
