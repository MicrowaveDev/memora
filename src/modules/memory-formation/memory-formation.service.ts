import { EmbeddingGenerationError, MemoryExtractionError } from '../../common/errors/app-error.js';
import { assertValidEmbedding } from '../embeddings/embedding.types.js';
import type { EmbeddingProvider } from '../embeddings/embedding.provider.js';
import type { ConflictService } from '../conflicts/conflict.service.js';
import type { MemoryService } from '../memories/memory.service.js';
import type { ConversationMessage, ExtractedMemory } from './extraction.schema.js';
import type { MemoryExtractor } from './memory-extractor.js';
import type { ExtractAndSaveResult } from './memory-formation.types.js';

const MIN_CANDIDATE_CONTENT_LENGTH = 5;
// ponytail: dedup scans up to this many recent memories of the same type per candidate;
// swap for a real similarity/index lookup once retrieval (Phase 3/4) exists.
const DEDUP_SCAN_LIMIT = 200;

function normalizeContent(content: string): string {
  return content.trim().toLowerCase().replace(/\s+/g, ' ');
}

function isPlausibleCandidate(candidate: ExtractedMemory): boolean {
  return candidate.content.trim().length >= MIN_CANDIDATE_CONTENT_LENGTH;
}

export class MemoryFormationService {
  constructor(
    private readonly extractor: MemoryExtractor,
    private readonly memoryService: MemoryService,
    private readonly embeddingProvider: EmbeddingProvider,
    private readonly embeddingDimensions: number,
    private readonly conflictService: ConflictService,
  ) {}

  async extractCandidates(conversation: ConversationMessage[]): Promise<ExtractedMemory[]> {
    let extracted: ExtractedMemory[];
    try {
      extracted = await this.extractor.extract(conversation);
    } catch {
      throw new MemoryExtractionError();
    }
    return extracted.filter(isPlausibleCandidate);
  }

  async extractAndSave(conversation: ConversationMessage[]): Promise<ExtractAndSaveResult> {
    const candidates = await this.extractCandidates(conversation);

    const result: ExtractAndSaveResult = { created: [], skipped: [] };
    const survivors: ExtractedMemory[] = [];
    const seenThisBatch = new Set<string>();

    for (const candidate of candidates) {
      const normalized = normalizeContent(candidate.content);

      if (seenThisBatch.has(normalized) || (await this.hasExistingDuplicate(candidate, normalized))) {
        result.skipped.push({ content: candidate.content, reason: 'duplicate' });
        continue;
      }

      survivors.push(candidate);
      seenThisBatch.add(normalized);
    }

    // Embeddings for the whole surviving batch are generated and validated
    // before anything is persisted, so a failure here leaves zero partial writes.
    const embeddings = await this.embedCandidates(survivors);

    for (let i = 0; i < survivors.length; i++) {
      const candidate = survivors[i] as ExtractedMemory;
      const embedding = embeddings[i] as number[];
      const memory = await this.memoryService.createMemoryWithEmbedding(
        {
          memoryType: candidate.memoryType,
          content: candidate.content,
          importance: candidate.importance,
          confidence: candidate.confidence,
        },
        embedding,
      );
      result.created.push(memory);

      // Conflict analysis reuses the embedding already computed above and must
      // never block memory formation: a newly created memory is persisted
      // regardless of whether relationship analysis succeeds.
      try {
        await this.conflictService.analyzeAndPersist(
          { id: memory.id, content: memory.content, createdAt: new Date(memory.createdAt) },
          embedding,
        );
      } catch (err) {
        console.warn('conflict analysis failed for memory', memory.id, err);
      }
    }

    return result;
  }

  private async embedCandidates(candidates: ExtractedMemory[]): Promise<number[][]> {
    if (candidates.length === 0) {
      return [];
    }

    let vectors: number[][];
    try {
      vectors = await this.embeddingProvider.embedBatch(candidates.map((c) => c.content));
    } catch {
      throw new EmbeddingGenerationError();
    }

    for (const vector of vectors) {
      assertValidEmbedding(vector, this.embeddingDimensions);
    }
    return vectors;
  }

  private async hasExistingDuplicate(
    candidate: ExtractedMemory,
    normalized: string,
  ): Promise<boolean> {
    const { items } = await this.memoryService.listMemories({
      memoryType: candidate.memoryType,
      status: 'active',
      limit: DEDUP_SCAN_LIMIT,
      offset: 0,
    });
    return items.some((memory) => normalizeContent(memory.content) === normalized);
  }
}
