import { ConflictAnalysisError, NotFoundError } from '../../common/errors/app-error.js';
import { assertValidEmbedding } from '../embeddings/embedding.types.js';
import type { EmbeddingProvider } from '../embeddings/embedding.provider.js';
import type { MemoryRepository } from '../memories/memory.repository.js';
import type { ConflictAnalyzer } from './conflict.analyzer.js';
import type { ConflictRepository } from './conflict.repository.js';
import { fromDbRelationshipType } from './conflict.types.js';
import type { AcceptedRelationship, RelationshipDto } from './conflict.types.js';

export interface ConflictAnalysisOutcome {
  relationshipsCreated: number;
}

export class ConflictService {
  constructor(
    private readonly memoryRepo: MemoryRepository,
    private readonly relationshipRepo: ConflictRepository,
    private readonly analyzer: ConflictAnalyzer,
    private readonly embeddingProvider: EmbeddingProvider,
    private readonly embeddingDimensions: number,
    private readonly candidateLimit: number,
    private readonly confidenceThreshold: number,
  ) {}

  /** Manual trigger (POST /:id/resolve-conflicts) for an already-existing
   * memory. Unlike the formation-flow path, we don't already have this
   * memory's embedding in hand, so it's regenerated fresh from its content —
   * simpler than reading the raw vector back out of pgvector's Unsupported
   * column, and deterministic for the same content either way. */
  async resolveConflictsForMemory(memoryId: string): Promise<ConflictAnalysisOutcome> {
    const memory = await this.memoryRepo.findById(memoryId);
    if (!memory) {
      throw new NotFoundError('MEMORY_NOT_FOUND', 'Memory not found.');
    }

    let embedding: number[];
    try {
      embedding = await this.embeddingProvider.embed(memory.content);
    } catch {
      throw new ConflictAnalysisError();
    }
    assertValidEmbedding(embedding, this.embeddingDimensions);

    return this.analyzeAndPersist(
      { id: memory.id, content: memory.content, createdAt: memory.createdAt },
      embedding,
    );
  }

  /**
   * Finds candidates via existing semantic retrieval (reused, not
   * reimplemented — see README), asks the LLM how the new memory relates to
   * them, and persists only what survives application-level policy: the
   * confidence threshold, a check that the LLM didn't hallucinate an id
   * outside the candidate set, and — for SUPERSEDES specifically — that the
   * new memory is not actually older than the one it claims to supersede.
   * The LLM never touches the database directly; it only produces candidates
   * this method decides whether to accept.
   */
  async analyzeAndPersist(
    sourceMemory: { id: string; content: string; createdAt: Date },
    embedding: number[],
  ): Promise<ConflictAnalysisOutcome> {
    const candidateRows = await this.memoryRepo.findSimilarMemories(embedding, {
      limit: this.candidateLimit,
    });
    const candidates = candidateRows
      .filter((row) => row.id !== sourceMemory.id)
      .map((row) => ({ id: row.id, content: row.content, createdAt: row.createdAt }));

    if (candidates.length === 0) {
      return { relationshipsCreated: 0 };
    }

    let analysis;
    try {
      analysis = await this.analyzer.analyze(sourceMemory.content, candidates);
    } catch {
      throw new ConflictAnalysisError();
    }

    const candidatesById = new Map(candidates.map((c) => [c.id, c]));
    const accepted: AcceptedRelationship[] = [];

    for (const rel of analysis.relationships) {
      if (rel.confidence < this.confidenceThreshold) {
        continue;
      }
      const candidate = candidatesById.get(rel.existingMemoryId);
      if (!candidate) {
        // The LLM referenced a memory id we never showed it — ignore rather
        // than trust an id we can't verify came from the candidate set.
        continue;
      }
      if (rel.relationship === 'supersedes' && sourceMemory.createdAt < candidate.createdAt) {
        // Never let an older memory supersede a newer one.
        continue;
      }
      accepted.push({
        targetMemoryId: rel.existingMemoryId,
        relationshipType: rel.relationship,
        confidence: rel.confidence,
        reason: rel.reason,
      });
    }

    if (accepted.length === 0) {
      return { relationshipsCreated: 0 };
    }

    const relationshipsCreated = await this.relationshipRepo.persistAcceptedRelationships(
      sourceMemory.id,
      accepted,
    );
    return { relationshipsCreated };
  }

  async getRelationshipsForMemory(memoryId: string): Promise<RelationshipDto[]> {
    const rows = await this.relationshipRepo.getRelationshipsForMemory(memoryId);
    return rows.map((row) => {
      const isSource = row.sourceMemoryId === memoryId;
      return {
        memoryId: isSource ? row.targetMemoryId : row.sourceMemoryId,
        direction: isSource ? ('outgoing' as const) : ('incoming' as const),
        type: fromDbRelationshipType(row.relationshipType),
        confidence: row.confidence,
        reason: row.reason,
        createdAt: row.createdAt.toISOString(),
      };
    });
  }
}
