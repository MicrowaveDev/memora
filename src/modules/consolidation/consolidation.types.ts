import type { MemoryDto } from '../memories/memory.service.js';

export interface ConsolidationResult {
  memory: MemoryDto;
  consolidatedFrom: string[];
}
