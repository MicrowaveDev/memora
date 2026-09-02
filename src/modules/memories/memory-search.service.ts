import { EmbeddingGenerationError, VectorSearchError } from '../../common/errors/app-error.js';
import { assertValidEmbedding } from '../embeddings/embedding.types.js';
import type { EmbeddingProvider } from '../embeddings/embedding.provider.js';
import { MemoryRepository } from './memory.repository.js';
import { fromDbMemoryType } from './memory.types.js';
import type { SearchMemoriesInput } from './memory.schema.js';
import type { MemoryDto } from './memory.service.js';
import { mergeCandidates } from './ranking/candidate-merge.js';
import { rankMemories } from './ranking/memory-ranker.js';
import type { MemoryRankingWeights } from './ranking/ranking.types.js';

export interface MemorySearchResultDto extends MemoryDto {
  similarity: number;
  score: number;
  scoreBreakdown?: {
    semantic: number;
    keyword: number;
    importance: number;
    confidence: number;
    recency: number;
  };
}

export interface SearchMemoriesResult {
  query: string;
  memories: MemorySearchResultDto[];
}

export class MemorySearchService {
  constructor(
    private readonly repo: MemoryRepository,
    private readonly embeddingProvider: EmbeddingProvider,
    private readonly embeddingDimensions: number,
    private readonly rankingWeights: MemoryRankingWeights,
    private readonly candidateLimit: number,
    private readonly recencyDecayDays: number,
  ) {}

  async search(input: SearchMemoriesInput): Promise<SearchMemoriesResult> {
    let embedding: number[];
    try {
      embedding = await this.embeddingProvider.embed(input.query);
    } catch {
      throw new EmbeddingGenerationError();
    }
    assertValidEmbedding(embedding, this.embeddingDimensions);

    const [semanticRows, keywordRows] = await Promise.all([
      this.repo.findSimilarMemories(embedding, {
        limit: this.candidateLimit,
        minSimilarity: input.minSimilarity,
        memoryType: input.memoryType,
      }),
      this.repo.findKeywordCandidates(input.query, {
        limit: this.candidateLimit,
        memoryType: input.memoryType,
      }),
    ]).catch(() => {
      throw new VectorSearchError();
    });

    const candidates = mergeCandidates(semanticRows, keywordRows);
    const ranked = rankMemories(candidates, this.rankingWeights, this.recencyDecayDays);

    const filtered =
      input.minScore !== undefined ? ranked.filter((r) => r.score >= input.minScore!) : ranked;
    const top = filtered.slice(0, input.limit);

    return {
      query: input.query,
      memories: top.map((ranked) => ({
        id: ranked.candidate.id,
        memoryType: fromDbMemoryType(ranked.candidate.memoryType),
        content: ranked.candidate.content,
        importance: ranked.candidate.importance,
        confidence: ranked.candidate.confidence,
        metadata: ranked.candidate.metadata,
        createdAt: ranked.candidate.createdAt.toISOString(),
        updatedAt: ranked.candidate.updatedAt.toISOString(),
        similarity: ranked.breakdown.semanticScore,
        score: ranked.score,
        ...(input.includeScores && {
          scoreBreakdown: {
            semantic: ranked.breakdown.semanticScore,
            keyword: ranked.breakdown.keywordScore,
            importance: ranked.breakdown.importanceScore,
            confidence: ranked.breakdown.confidenceScore,
            recency: ranked.breakdown.recencyScore,
          },
        }),
      })),
    };
  }
}
