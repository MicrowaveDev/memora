import type { Env } from '../../config/env.js';

export interface ConsolidationConfig {
  /** Off by default — the auto-consolidation cron is opt-in. */
  enabled: boolean;
  similarityThreshold: number;
  maxGroupSize: number;
  maxGroups: number;
  scanLimit: number;
}

export function consolidationConfigFromEnv(env: Env): ConsolidationConfig {
  return {
    enabled: env.MEMORY_CONSOLIDATION_ENABLED,
    similarityThreshold: env.MEMORY_CONSOLIDATION_SIMILARITY_THRESHOLD,
    maxGroupSize: env.MEMORY_CONSOLIDATION_MAX_GROUP_SIZE,
    maxGroups: env.MEMORY_CONSOLIDATION_MAX_GROUPS_PER_RUN,
    scanLimit: env.MEMORY_CONSOLIDATION_SCAN_LIMIT,
  };
}
