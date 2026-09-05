import { NotFoundError } from '../../common/errors/app-error.js';
import { fromDbRelationshipType } from '../conflicts/conflict.types.js';
import type { MemoryRepository } from '../memories/memory.repository.js';
import { fromDbMemoryOrigin, fromDbMemoryStatus, fromDbMemoryType } from '../memories/memory.types.js';
import type { GraphRepository } from './graph.repository.js';
import type {
  GraphMemoryRow,
  GraphNode,
  GraphRelationshipDto,
  GraphRelationshipRow,
  MemoryGraphResult,
  RelatedMemoriesResult,
} from './graph.types.js';

function toGraphNode(row: GraphMemoryRow): GraphNode {
  return {
    id: row.id,
    memoryType: fromDbMemoryType(row.memoryType),
    content: row.content,
    importance: row.importance,
    confidence: row.confidence,
    status: fromDbMemoryStatus(row.status),
    origin: fromDbMemoryOrigin(row.origin),
  };
}

function toGraphRelationship(row: GraphRelationshipRow): GraphRelationshipDto {
  return {
    id: row.id,
    sourceMemoryId: row.sourceMemoryId,
    targetMemoryId: row.targetMemoryId,
    relationshipType: fromDbRelationshipType(row.relationshipType),
    confidence: row.confidence,
    reason: row.reason,
  };
}

const byId = <T extends { id: string }>(a: T, b: T) => a.id.localeCompare(b.id);

export class GraphService {
  constructor(
    private readonly memoryRepo: MemoryRepository,
    private readonly graphRepo: GraphRepository,
  ) {}

  /**
   * Bounded BFS over MemoryRelationship, treated as an undirected graph for
   * traversal purposes even though each edge is stored with a fixed direction
   * (see schema.prisma). The root is always included regardless of its own
   * status (the caller asked about this exact memory), but every memory
   * *discovered* while traversing is only added if it's ACTIVE — an
   * ARCHIVED/SUPERSEDED neighbor is excluded and never expanded further.
   *
   * Processes one BFS level (the whole frontier) per relationship query and
   * per memory-hydration query, not one node at a time, so a k-node graph
   * costs O(depth) queries rather than O(nodes).
   */
  async getGraph(rootId: string, depth: number, maxNodes: number): Promise<MemoryGraphResult> {
    const root = await this.memoryRepo.findById(rootId);
    if (!root) {
      throw new NotFoundError('MEMORY_NOT_FOUND', 'Memory not found.');
    }

    const nodesById = new Map<string, GraphMemoryRow>([[root.id, root]]);
    const visited = new Set<string>([root.id]);
    const relationshipsById = new Map<string, GraphRelationshipRow>();

    let frontier = [root.id];
    let currentDepth = 0;

    while (frontier.length > 0 && currentDepth < depth && nodesById.size < maxNodes) {
      const rels = await this.graphRepo.findRelationshipsForMemoryIds(frontier);

      const candidateIds = new Set<string>();
      for (const rel of rels) {
        relationshipsById.set(rel.id, rel);
        if (!visited.has(rel.sourceMemoryId)) candidateIds.add(rel.sourceMemoryId);
        if (!visited.has(rel.targetMemoryId)) candidateIds.add(rel.targetMemoryId);
      }

      if (candidateIds.size === 0) {
        break;
      }

      const candidateRows = await this.memoryRepo.findByIds(Array.from(candidateIds));
      const activeCandidates = candidateRows.filter((m) => m.status === 'ACTIVE').sort(byId);

      const remainingBudget = maxNodes - nodesById.size;
      const accepted = activeCandidates.slice(0, remainingBudget);

      const nextFrontier: string[] = [];
      for (const memory of accepted) {
        nodesById.set(memory.id, memory);
        visited.add(memory.id);
        nextFrontier.push(memory.id);
      }

      frontier = nextFrontier;
      currentDepth += 1;
    }

    const finalRelationships = Array.from(relationshipsById.values())
      .filter((rel) => nodesById.has(rel.sourceMemoryId) && nodesById.has(rel.targetMemoryId))
      .sort(byId);

    return {
      rootMemoryId: rootId,
      depth,
      nodes: Array.from(nodesById.values()).sort(byId).map(toGraphNode),
      relationships: finalRelationships.map(toGraphRelationship),
    };
  }

  /** Simpler than getGraph: one hop only, via explicit relationship edges —
   * no BFS, no semantic search. */
  async getRelatedMemories(memoryId: string, limit: number): Promise<RelatedMemoriesResult> {
    const memory = await this.memoryRepo.findById(memoryId);
    if (!memory) {
      throw new NotFoundError('MEMORY_NOT_FOUND', 'Memory not found.');
    }

    const rels = await this.graphRepo.findRelationshipsForMemoryIds([memoryId]);
    if (rels.length === 0) {
      return { memoryId, relatedMemories: [] };
    }

    const otherIds = Array.from(
      new Set(rels.map((rel) => (rel.sourceMemoryId === memoryId ? rel.targetMemoryId : rel.sourceMemoryId))),
    );
    const otherMemories = await this.memoryRepo.findByIds(otherIds);
    const activeById = new Map(otherMemories.filter((m) => m.status === 'ACTIVE').map((m) => [m.id, m]));

    const relatedMemories = rels
      .slice()
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((rel) => {
        const otherId = rel.sourceMemoryId === memoryId ? rel.targetMemoryId : rel.sourceMemoryId;
        const other = activeById.get(otherId);
        if (!other) return null;
        return {
          memory: { id: other.id, content: other.content, memoryType: fromDbMemoryType(other.memoryType) },
          relationship: {
            type: fromDbRelationshipType(rel.relationshipType),
            confidence: rel.confidence,
            reason: rel.reason,
          },
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null)
      .slice(0, limit);

    return { memoryId, relatedMemories };
  }
}
