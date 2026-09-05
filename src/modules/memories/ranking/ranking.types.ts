import type {
  MemoryOrigin as PrismaMemoryOrigin,
  MemoryStatus as PrismaMemoryStatus,
  MemoryType as PrismaMemoryType,
} from '../../../prisma-client.js';

export interface MemoryRankingWeights {
  semantic: number;
  keyword: number;
  importance: number;
  confidence: number;
  recency: number;
}

export interface MemoryRankingFeatures {
  semanticScore: number;
  keywordScore: number;
  importanceScore: number;
  confidenceScore: number;
  recencyScore: number;
}

/** A candidate after semantic + keyword retrieval have been merged and the
 * keyword signal normalized, but before final scoring. */
export interface RankingCandidate {
  id: string;
  memoryType: PrismaMemoryType;
  content: string;
  importance: number;
  confidence: number;
  metadata: unknown;
  createdAt: Date;
  updatedAt: Date;
  /** Lifecycle (Phase 5) fields carried through as display-only pass-through
   * data — NOT a ranking signal (see README: strength intentionally does not
   * influence hybrid ranking, to avoid a frequently-retrieved feedback loop). */
  accessCount: number;
  lastAccessedAt: Date | null;
  strength: number;
  status: PrismaMemoryStatus;
  /** Phase 7: user-stated fact vs. LLM-derived reflection — see
   * calculateFinalScore's modest origin penalty and README "Memory Origin". */
  origin: PrismaMemoryOrigin;
  /** Raw pgvector cosine similarity, 0 if this candidate had no semantic match. */
  semanticSimilarity: number;
  /** ts_rank normalized (min-max) against the keyword result set, 0 if no keyword match. */
  normalizedKeywordScore: number;
}

export interface RankedMemory {
  candidate: RankingCandidate;
  score: number;
  breakdown: MemoryRankingFeatures;
}
