import type { MemoryDto } from '../memories/memory.service.js';

export interface ConsolidationResult {
  memory: MemoryDto;
  consolidatedFrom: string[];
}

export interface ConsolidationScanOptions {
  /** Only merge memories at or above this cosine similarity (near-duplicates). */
  similarityThreshold: number;
  /** Merge at most this many memories into one group. */
  maxGroupSize: number;
  /** Consolidate at most this many groups per run. */
  maxGroups: number;
  /** How many active memories to scan as potential seeds. */
  scanLimit: number;
}

export interface ConsolidationScanResult {
  groupsConsolidated: number;
  memoriesMerged: number;
}
