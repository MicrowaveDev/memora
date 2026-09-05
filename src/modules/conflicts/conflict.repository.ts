import { ValidationError } from '../../common/errors/app-error.js';
import type { PrismaClient } from '../../prisma-client.js';
import { toDbRelationshipType } from './conflict.types.js';
import type { AcceptedRelationship, LLMRelationshipType } from './conflict.types.js';

export class ConflictRepository {
  constructor(private readonly prisma: PrismaClient) {}

  getRelationshipsForMemory(memoryId: string) {
    return this.prisma.memoryRelationship.findMany({
      where: { OR: [{ sourceMemoryId: memoryId }, { targetMemoryId: memoryId }] },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Low-level single-relationship create, used directly by tests and as the
   * one place self-references are rejected with a clean error (the database
   * CHECK constraint is the backstop if this is ever bypassed). Idempotent:
   * an identical (source, target, type) triple is a no-op, not an error. */
  async createRelationship(
    sourceMemoryId: string,
    targetMemoryId: string,
    relationshipType: LLMRelationshipType,
    confidence: number,
    reason: string,
  ): Promise<void> {
    if (sourceMemoryId === targetMemoryId) {
      throw new ValidationError('A memory cannot have a relationship with itself.');
    }
    await this.prisma.memoryRelationship.upsert({
      where: {
        memory_relationships_unique: {
          sourceMemoryId,
          targetMemoryId,
          relationshipType: toDbRelationshipType(relationshipType),
        },
      },
      create: {
        sourceMemoryId,
        targetMemoryId,
        relationshipType: toDbRelationshipType(relationshipType),
        confidence,
        reason,
      },
      update: {},
    });
  }

  /** Creates relationships from a new (source) memory to accepted target
   * candidates, and — for any SUPERSEDES relationship — marks the target
   * SUPERSEDED, all in one transaction (each pairing's create+status-update is
   * atomic together). Self-referencing entries are filtered out defensively
   * rather than aborting the whole batch — this processes LLM output, where
   * one bad entry shouldn't discard otherwise-valid relationships. */
  async persistAcceptedRelationships(
    sourceMemoryId: string,
    accepted: AcceptedRelationship[],
  ): Promise<number> {
    const valid = accepted.filter((r) => r.targetMemoryId !== sourceMemoryId);
    if (valid.length === 0) {
      return 0;
    }

    await this.prisma.$transaction(async (tx) => {
      for (const rel of valid) {
        await tx.memoryRelationship.upsert({
          where: {
            memory_relationships_unique: {
              sourceMemoryId,
              targetMemoryId: rel.targetMemoryId,
              relationshipType: toDbRelationshipType(rel.relationshipType),
            },
          },
          create: {
            sourceMemoryId,
            targetMemoryId: rel.targetMemoryId,
            relationshipType: toDbRelationshipType(rel.relationshipType),
            confidence: rel.confidence,
            reason: rel.reason,
          },
          update: {},
        });

        if (rel.relationshipType === 'supersedes') {
          await tx.memory.update({
            where: { id: rel.targetMemoryId },
            data: { status: 'SUPERSEDED' },
          });
        }
      }
    });

    return valid.length;
  }
}
