import type { Env } from '../../../config/env.js';
import type { MemoryRankingWeights } from './ranking.types.js';

/** Weight validity (>= 0, sum ~= 1) is enforced by env.ts at startup — this only
 * reshapes the flat MEMORY_*_WEIGHT env vars into the domain type. */
export function rankingWeightsFromEnv(env: Env): MemoryRankingWeights {
  return {
    semantic: env.MEMORY_SEMANTIC_WEIGHT,
    keyword: env.MEMORY_KEYWORD_WEIGHT,
    importance: env.MEMORY_IMPORTANCE_WEIGHT,
    confidence: env.MEMORY_CONFIDENCE_WEIGHT,
    recency: env.MEMORY_RECENCY_WEIGHT,
  };
}
