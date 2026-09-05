import {
  MemoryNotActiveError,
  NotFoundError,
  ReflectionEmbeddingFailedError,
  ReflectionEvidenceInvalidError,
  ReflectionGenerationFailedError,
  ReflectionSourceInvalidError,
} from '../../common/errors/app-error.js';
import { assertValidEmbedding } from '../embeddings/embedding.types.js';
import type { EmbeddingProvider } from '../embeddings/embedding.provider.js';
import type { GraphService } from '../graph/graph.service.js';
import type { MemoryRepository } from '../memories/memory.repository.js';
import { toMemoryDto } from '../memories/memory.service.js';
import type { ReflectionAnalyzer } from './reflection.analyzer.js';
import type { ReflectionRepository } from './reflection.repository.js';
import { MAX_REFLECTION_SOURCES, MIN_REFLECTION_SOURCES, type ReflectRequestInput } from './reflection.schema.js';
import type { ReflectionOutcome, ReflectionSourceMemory } from './reflection.types.js';

export class ReflectionService {
  constructor(
    private readonly memoryRepo: MemoryRepository,
    private readonly reflectionRepo: ReflectionRepository,
    private readonly analyzer: ReflectionAnalyzer,
    private readonly embeddingProvider: EmbeddingProvider,
    private readonly embeddingDimensions: number,
    private readonly graphService: GraphService,
  ) {}

  async reflect(input: ReflectRequestInput): Promise<ReflectionOutcome> {
    const sourceIds = input.includeGraph
      ? await this.resolveSourceIdsFromGraph(input.memoryIds[0] as string, input.depth, input.maxNodes)
      : input.memoryIds;

    const memories = await this.memoryRepo.findByIds(sourceIds);
    if (memories.length !== sourceIds.length) {
      throw new NotFoundError('MEMORY_NOT_FOUND', 'One or more memories were not found.');
    }
    if (memories.some((m) => m.status !== 'ACTIVE')) {
      throw new MemoryNotActiveError('Only active memories can be used as reflection evidence.');
    }
    // Prevents recursive reflection chains (reflection-of-a-reflection) — a
    // reflection may only be derived from memories the user actually stated.
    if (memories.some((m) => m.origin === 'LLM_DERIVED')) {
      throw new ReflectionSourceInvalidError(
        'An LLM-derived memory (a previous reflection) cannot be used as reflection evidence.',
      );
    }

    const sources: ReflectionSourceMemory[] = memories.map((m) => ({ id: m.id, content: m.content }));

    // The LLM call happens before any persistence — a failure here leaves
    // every source memory completely untouched.
    let result;
    try {
      result = await this.analyzer.analyze(sources);
    } catch {
      throw new ReflectionGenerationFailedError();
    }

    if (result.reflection === null) {
      return {
        memory: null,
        evidence: [],
        reason: result.reason ?? 'The selected memories do not contain a meaningful common pattern.',
      };
    }

    const sourceIdSet = new Set(sourceIds);
    const evidenceIds = result.reflection.evidenceMemoryIds;
    if (evidenceIds.some((id) => !sourceIdSet.has(id))) {
      throw new ReflectionEvidenceInvalidError();
    }

    // The embedding must succeed before the transaction begins — no
    // reflection is created unless it can be fully persisted with a
    // searchable embedding.
    let embedding: number[];
    try {
      embedding = await this.embeddingProvider.embed(result.reflection.content);
    } catch {
      throw new ReflectionEmbeddingFailedError();
    }
    assertValidEmbedding(embedding, this.embeddingDimensions);

    const reflection = result.reflection;
    const newMemory = await this.reflectionRepo.persistReflection(
      evidenceIds,
      {
        memoryType: 'semantic',
        content: reflection.content,
        importance: reflection.importance,
        confidence: reflection.confidence,
        origin: 'llm_derived',
      },
      embedding,
    );

    const contentById = new Map(memories.map((m) => [m.id, m.content]));
    const evidence = evidenceIds.map((id) => ({ id, content: contentById.get(id) as string }));

    return { memory: toMemoryDto(newMemory), evidence };
  }

  /** includeGraph mode: expand a single seed memory into a bounded ACTIVE,
   * USER_STATED neighborhood via the Phase 7 graph, and use that as the
   * evidence pool. Never recursive — the graph itself only traverses
   * relationships that already exist, it doesn't trigger new reflections. */
  private async resolveSourceIdsFromGraph(
    seedId: string,
    depth: number,
    maxNodes: number,
  ): Promise<string[]> {
    const graph = await this.graphService.getGraph(seedId, depth, maxNodes);
    const eligibleIds = graph.nodes
      .filter((node) => node.status === 'active' && node.origin === 'user_stated')
      .map((node) => node.id);

    if (eligibleIds.length < MIN_REFLECTION_SOURCES) {
      throw new ReflectionSourceInvalidError(
        `Graph expansion around the seed memory produced fewer than ${MIN_REFLECTION_SOURCES} eligible (active, user-stated) memories.`,
      );
    }

    return eligibleIds.slice(0, MAX_REFLECTION_SOURCES);
  }
}
