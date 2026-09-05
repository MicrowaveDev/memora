import type { PrismaClient } from '../../prisma-client.js';
import { MemoryRepository, type CreateMemoryData } from '../memories/memory.repository.js';
import type { MemoryRow } from '../memories/memory.types.js';

export class ConsolidationRepository {
  constructor(private readonly prisma: PrismaClient) {}

  /**
   * Creates the consolidated memory (with its embedding), records CONSOLIDATES
   * provenance to each source, and archives the sources — all in one
   * transaction, so a failure partway through leaves neither a dangling new
   * memory nor prematurely archived sources. The transaction only starts once
   * the caller has already generated and validated the new embedding (see
   * consolidation.service.ts) — nothing here can fail on the embedding step.
   */
  async persistConsolidation(
    sourceMemoryIds: string[],
    newMemoryData: CreateMemoryData,
    embedding: number[],
  ): Promise<MemoryRow> {
    return this.prisma.$transaction(async (tx) => {
      const txMemoryRepo = new MemoryRepository(tx);
      const newMemory = await txMemoryRepo.createWithEmbedding(newMemoryData, embedding);

      for (const sourceId of sourceMemoryIds) {
        await tx.memoryRelationship.create({
          data: {
            sourceMemoryId: newMemory.id,
            targetMemoryId: sourceId,
            relationshipType: 'CONSOLIDATES',
            confidence: 1.0,
            reason: 'Consolidated from multiple related memories.',
          },
        });
      }

      await tx.memory.updateMany({
        where: { id: { in: sourceMemoryIds } },
        data: { status: 'ARCHIVED' },
      });

      return newMemory;
    });
  }
}
