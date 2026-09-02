import type { MemoryDto } from '../memories/memory.service.js';
import type { SkippedCandidate } from './extraction.schema.js';

export interface ExtractAndSaveResult {
  created: MemoryDto[];
  skipped: SkippedCandidate[];
}
