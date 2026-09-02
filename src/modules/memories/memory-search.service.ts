import { EmbeddingGenerationError, VectorSearchError } from '../../common/errors/app-error.js';
import { assertValidEmbedding } from '../embeddings/embedding.types.js';
import type { EmbeddingProvider } from '../embeddings/embedding.provider.js';
import { MemoryRepository } from './memory.repository.js';
import { fromDbMemoryType } from './memory.types.js';
import type { SearchMemoriesInput } from './memory.schema.js';
import type { MemoryDto } from './memory.service.js';

export interface MemorySearchResultDto extends MemoryDto {
  similarity: number;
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
  ) {}

  async search(input: SearchMemoriesInput): Promise<SearchMemoriesResult> {
    let embedding: number[];
    try {
      embedding = await this.embeddingProvider.embed(input.query);
    } catch {
      throw new EmbeddingGenerationError();
    }
    assertValidEmbedding(embedding, this.embeddingDimensions);

    const rows = await this.repo
      .findSimilarMemories(embedding, {
        limit: input.limit,
        minSimilarity: input.minSimilarity,
        memoryType: input.memoryType,
      })
      .catch(() => {
        throw new VectorSearchError();
      });

    return {
      query: input.query,
      memories: rows.map((row) => ({
        id: row.id,
        memoryType: fromDbMemoryType(row.memoryType),
        content: row.content,
        importance: row.importance,
        confidence: row.confidence,
        metadata: row.metadata,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        similarity: row.similarity,
      })),
    };
  }
}
