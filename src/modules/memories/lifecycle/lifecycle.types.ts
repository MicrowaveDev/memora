export interface ReinforcementConfig {
  reinforcementAmount: number;
  maxStrength: number;
}

export interface ArchivePolicyConfig {
  decayDays: number;
  archiveAfterDays: number;
  archiveStrengthThreshold: number;
  importanceProtectionThreshold: number;
}

export interface LifecycleConfig extends ReinforcementConfig, ArchivePolicyConfig {
  batchSize: number;
}

/** The subset of a memory's fields lifecycle maintenance needs to decide on. */
export interface LifecycleCandidate {
  id: string;
  importance: number;
  strength: number;
  lastAccessedAt: Date | null;
  createdAt: Date;
}

export interface LifecycleMaintenanceResult {
  processed: number;
  reinforced: number;
  archived: number;
  skipped: number;
}

export interface LifecycleStats {
  active: number;
  archived: number;
  neverAccessed: number;
  averageAccessCount: number;
}
