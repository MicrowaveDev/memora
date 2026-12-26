import { EmbeddingGenerationError, VectorSearchError } from '../../common/errors/app-error.js';
import { assertValidEmbedding } from '../embeddings/embedding.types.js';
import type { EmbeddingProvider } from '../embeddings/embedding.provider.js';
import { MemoryRepository, type CandidateScope } from './memory.repository.js';
import { fromDbMemoryStatus, fromDbMemoryType } from './memory.types.js';
import type { SearchMemoriesInput } from './memory.schema.js';
import type { MemoryDto } from './memory.service.js';
import { mergeCandidates } from './ranking/candidate-merge.js';
import { rankMemories } from './ranking/memory-ranker.js';
import type { MemoryRankingWeights } from './ranking/ranking.types.js';
import type { LifecycleService } from './lifecycle/lifecycle.service.js';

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
    private readonly lifecycleService: LifecycleService,
  ) {}

  async search(input: SearchMemoriesInput, signal?: AbortSignal,
    scope?: CandidateScope): Promise<SearchMemoriesResult> {
    signal?.throwIfAborted();
    let embedding: number[];
    try {
      embedding = await this.embeddingProvider.embed(input.query, signal);
    } catch {
      signal?.throwIfAborted();
      throw new EmbeddingGenerationError();
    }
    assertValidEmbedding(embedding, this.embeddingDimensions);

    const options = { limit: this.candidateLimit, minSimilarity: input.minSimilarity, memoryType: input.memoryType };
    const [semanticRows, keywordRows] = await (scope
      ? this.repo.findScopedCandidates(input.query, embedding, options, scope)
      : Promise.all([
        this.repo.findSimilarMemories(embedding, options),
        this.repo.findKeywordCandidates(input.query, options),
      ])).catch(() => {
      throw new VectorSearchError();
    });

    signal?.throwIfAborted();
    const candidates = mergeCandidates(semanticRows, keywordRows);
    const ranked = rankMemories(candidates, this.rankingWeights, this.recencyDecayDays);

    if (scope?.preferredTags?.length) {
      const preferred = new Set([...semanticRows, ...keywordRows].filter(row => row.preferred).map(row => row.id));
      // Stable sort preserves existing tie breakers within each group.
      ranked.sort((a, b) => b.score - a.score ||
        Number(preferred.has(b.candidate.id)) - Number(preferred.has(a.candidate.id)));
    }

    const filtered =
      input.minScore !== undefined ? ranked.filter((r) => r.score >= input.minScore!) : ranked;
    const top = filtered.slice(0, input.limit);

    // Access is recorded (and strength reinforced) only for what's actually
    // returned here, after ranking/filtering — never for raw candidates — and
    // `top` already has each memory at most once (mergeCandidates dedupes by
    // id), so a memory matched by both semantic and keyword retrieval still
    // counts as exactly one access.
    if (!scope) {
      await this.lifecycleService.recordAccessAndReinforce(
        top.map((r) => ({ id: r.candidate.id, strength: r.candidate.strength })),
      );
    }

    return {
      query: input.query,
      memories: top.map((ranked) => ({
        id: ranked.candidate.id,
        memoryType: fromDbMemoryType(ranked.candidate.memoryType),
        content: ranked.candidate.content,
        importance: ranked.candidate.importance,
        confidence: ranked.candidate.confidence,
        metadata: ranked.candidate.metadata,
        accessCount: ranked.candidate.accessCount,
        lastAccessedAt: ranked.candidate.lastAccessedAt?.toISOString() ?? null,
        strength: ranked.candidate.strength,
        status: fromDbMemoryStatus(ranked.candidate.status),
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
