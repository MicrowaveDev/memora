import type { PrismaClient } from '../../prisma-client.js';
import { MemoryRepository, type CreateMemoryData } from '../memories/memory.repository.js';
import type { MemoryRow } from '../memories/memory.types.js';

export class ReflectionRepository {
  constructor(private readonly prisma: PrismaClient) {}

  /**
   * Creates the reflection memory (with its embedding, origin='llm_derived')
   * and its DERIVED_FROM provenance edges in one short transaction — started
   * only after the LLM call and embedding have already succeeded (see
   * reflection.service.ts), so nothing here can fail on either of those.
   * Unlike consolidation, source memories are never modified: a reflection
   * doesn't replace or archive what it was derived from.
   */
  async persistReflection(
    evidenceMemoryIds: string[],
    newMemoryData: CreateMemoryData,
    embedding: number[],
  ): Promise<MemoryRow> {
    return this.prisma.$transaction(async (tx) => {
      const txMemoryRepo = new MemoryRepository(tx);
      const reflection = await txMemoryRepo.createWithEmbedding(newMemoryData, embedding);

      for (const evidenceId of evidenceMemoryIds) {
        await tx.memoryRelationship.create({
          data: {
            sourceMemoryId: reflection.id,
            targetMemoryId: evidenceId,
            relationshipType: 'DERIVED_FROM',
            confidence: 1.0,
            reason: 'Reflection derived from this memory.',
          },
        });
      }

      return reflection;
    });
  }
}
