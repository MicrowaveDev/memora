import type { Env } from '../../../config/env.js';
import type { LifecycleConfig } from './lifecycle.types.js';

export function lifecycleConfigFromEnv(env: Env): LifecycleConfig {
  return {
    reinforcementAmount: env.MEMORY_REINFORCEMENT_AMOUNT,
    maxStrength: env.MEMORY_MAX_STRENGTH,
    decayDays: env.MEMORY_DECAY_DAYS,
    archiveAfterDays: env.MEMORY_ARCHIVE_AFTER_DAYS,
    archiveStrengthThreshold: env.MEMORY_ARCHIVE_STRENGTH_THRESHOLD,
    importanceProtectionThreshold: env.MEMORY_IMPORTANCE_PROTECTION_THRESHOLD,
    batchSize: env.MEMORY_LIFECYCLE_BATCH_SIZE,
  };
}
