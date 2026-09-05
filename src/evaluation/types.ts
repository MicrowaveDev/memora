import type { MemoryOrigin, MemoryStatus, MemoryType } from '../modules/memories/memory.types.js';

/** One memory in the evaluation corpus. `key` is a stable local id used to
 * reference this memory from query cases — the real database id is assigned
 * at seed time and never hardcoded in the dataset. */
export interface EvalMemorySeed {
  key: string;
  content: string;
  memoryType?: MemoryType;
  importance?: number;
  confidence?: number;
  origin?: MemoryOrigin;
  /** Defaults to 'active'. Set to 'archived'/'superseded' to seed a memory
   * that retrieval must exclude (see PART 12/14: archived + superseded cases). */
  status?: MemoryStatus;
}

export type RetrievalCategory =
  | 'semantic'
  | 'paraphrase'
  | 'keyword'
  | 'unrelated'
  | 'conflict'
  | 'refined'
  | 'archived'
  | 'reflection';

export interface RetrievalQueryCase {
  id: string;
  category: RetrievalCategory;
  description: string;
  query: string;
  /** Keys (from the corpus) that count as a correct hit for Recall/Precision/MRR. */
  relevantKeys: string[];
  /** Keys that must NOT appear in the top-K results (e.g. a superseded or
   * archived memory) — checked independently of the Recall/Precision math. */
  excludedKeys?: string[];
}

export interface MemoryEvaluationDataset {
  memories: EvalMemorySeed[];
  queries: RetrievalQueryCase[];
}

export interface RetrievalMetricsSummary {
  /** Number of queries the aggregate was computed over (queries with at
   * least one relevantKey — an 'unrelated' query has none and is excluded). */
  count: number;
  recallAt1: number;
  recallAt5: number;
  precisionAt5: number;
  hitRateAt5: number;
  mrr: number;
}

export interface QueryEvalDetail {
  caseId: string;
  category: RetrievalCategory;
  rankedKeys: string[];
  recallAt5: number;
  hitRateAt5: number;
  reciprocalRank: number;
  leakedExcludedKeys: string[];
}

export interface RetrievalEvaluationResult {
  summary: RetrievalMetricsSummary;
  perQuery: QueryEvalDetail[];
}

export interface QualityCheckResult {
  name: string;
  passed: boolean;
  detail?: string;
}

export interface ReflectionEvalCaseResult {
  name: string;
  expectedOutcome: 'grounded' | 'rejected';
  passed: boolean;
  detail?: string;
}

export interface EvaluationReport {
  datasetSize: { memories: number; queries: number };
  hybrid: RetrievalEvaluationResult;
  keywordBaseline: RetrievalEvaluationResult;
  lifecycle: QualityCheckResult[];
  conflictResolution: QualityCheckResult[];
  deduplication: QualityCheckResult[];
  falseMemory: QualityCheckResult[];
  reflection: ReflectionEvalCaseResult[];
}
