import { MemoryExtractionError } from '../../common/errors/app-error.js';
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
    const savedThisBatch = new Set<string>();

    for (const candidate of candidates) {
      const normalized = normalizeContent(candidate.content);

      if (savedThisBatch.has(normalized) || (await this.hasExistingDuplicate(candidate, normalized))) {
        result.skipped.push({ content: candidate.content, reason: 'duplicate' });
        continue;
      }

      const memory = await this.memoryService.createMemory({
        memoryType: candidate.memoryType,
        content: candidate.content,
        importance: candidate.importance,
        confidence: candidate.confidence,
      });
      result.created.push(memory);
      savedThisBatch.add(normalized);
    }

    return result;
  }

  private async hasExistingDuplicate(
    candidate: ExtractedMemory,
    normalized: string,
  ): Promise<boolean> {
    const { items } = await this.memoryService.listMemories({
      memoryType: candidate.memoryType,
      limit: DEDUP_SCAN_LIMIT,
      offset: 0,
    });
    return items.some((memory) => normalizeContent(memory.content) === normalized);
  }
}
