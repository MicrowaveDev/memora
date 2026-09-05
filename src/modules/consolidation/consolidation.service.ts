import {
  ConsolidationFailedError,
  EmbeddingGenerationError,
  NotFoundError,
  ValidationError,
} from '../../common/errors/app-error.js';
import { assertValidEmbedding } from '../embeddings/embedding.types.js';
import type { EmbeddingProvider } from '../embeddings/embedding.provider.js';
import type { LLMProvider } from '../memory-formation/llm-provider.js';
import type { MemoryRepository } from '../memories/memory.repository.js';
import { toMemoryDto } from '../memories/memory.service.js';
import { buildConsolidationPrompt } from './consolidation-prompt.js';
import { consolidationLLMResultSchema } from './consolidation.schema.js';
import type { ConsolidationRepository } from './consolidation.repository.js';
import type { ConsolidationResult } from './consolidation.types.js';

export class ConsolidationService {
  constructor(
    private readonly memoryRepo: MemoryRepository,
    private readonly consolidationRepo: ConsolidationRepository,
    private readonly llmProvider: LLMProvider,
    private readonly embeddingProvider: EmbeddingProvider,
    private readonly embeddingDimensions: number,
  ) {}

  async consolidate(memoryIds: string[]): Promise<ConsolidationResult> {
    const uniqueIds = Array.from(new Set(memoryIds));
    if (uniqueIds.length < 2) {
      throw new ValidationError('At least 2 distinct memory ids are required.');
    }

    const memories = await this.memoryRepo.findByIds(uniqueIds);
    if (memories.length !== uniqueIds.length) {
      throw new NotFoundError('MEMORY_NOT_FOUND', 'One or more memories were not found.');
    }
    if (memories.some((m) => m.status !== 'ACTIVE')) {
      throw new ValidationError('Only active memories can be consolidated.');
    }

    // The LLM call happens before any persistence — a failure here leaves the
    // source memories completely untouched.
    const prompt = buildConsolidationPrompt(memories);
    let result;
    try {
      result = await this.llmProvider.generateStructured(prompt, consolidationLLMResultSchema);
    } catch {
      throw new ConsolidationFailedError();
    }

    // The embedding must succeed before the transaction begins — no source
    // memory is archived unless the new memory can be fully persisted.
    let embedding: number[];
    try {
      embedding = await this.embeddingProvider.embed(result.content);
    } catch {
      throw new EmbeddingGenerationError();
    }
    assertValidEmbedding(embedding, this.embeddingDimensions);

    const newMemory = await this.consolidationRepo.persistConsolidation(
      uniqueIds,
      {
        memoryType: result.memoryType,
        content: result.content,
        importance: result.importance,
        confidence: result.confidence,
      },
      embedding,
    );

    return {
      memory: toMemoryDto(newMemory),
      consolidatedFrom: uniqueIds,
    };
  }
}
