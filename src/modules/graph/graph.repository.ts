import type { PrismaClient } from '../../prisma-client.js';
import type { GraphRelationshipRow } from './graph.types.js';

export class GraphRepository {
  constructor(private readonly prisma: PrismaClient) {}

  /** Batch-fetches every relationship touching any of the given memory ids, in
   * either direction, in a single query — this is what lets BFS process a
   * whole frontier level per query instead of one lookup per node. */
  async findRelationshipsForMemoryIds(ids: string[]): Promise<GraphRelationshipRow[]> {
    if (ids.length === 0) {
      return [];
    }
    return this.prisma.memoryRelationship.findMany({
      where: { OR: [{ sourceMemoryId: { in: ids } }, { targetMemoryId: { in: ids } }] },
    });
  }
}
