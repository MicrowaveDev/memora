import { NotFoundError } from '../../../common/errors/app-error.js';
import type { MemoryRepository } from '../memory.repository.js';
import { isPrismaNotFound, toMemoryDto, type MemoryDto } from '../memory.service.js';
import {
  calculateEffectiveStrength,
  calculateMemoryAgeDays,
  getLifecycleReferenceDate,
  reinforceMemory,
  shouldArchive,
} from './lifecycle.policy.js';
import type { LifecycleConfig, LifecycleMaintenanceResult, LifecycleStats } from './lifecycle.types.js';

export interface AccessedMemory {
  id: string;
  strength: number;
}

export class LifecycleService {
  constructor(
    private readonly repo: MemoryRepository,
    private readonly config: LifecycleConfig,
  ) {}

  /** Called once per search request, after final ranking, with exactly the
   * memories actually returned (already deduplicated by the caller) — never
   * from candidate generation, and never more than one access per memory
   * regardless of how many retrieval strategies matched it. */
  async recordAccessAndReinforce(memories: AccessedMemory[]): Promise<void> {
    if (memories.length === 0) {
      return;
    }
    const updates = memories.map((memory) => ({
      id: memory.id,
      newStrength: reinforceMemory(
        memory.strength,
        this.config.reinforcementAmount,
        this.config.maxStrength,
      ),
    }));
    await this.repo.recordAccessAndReinforce(updates, new Date());
  }

  /** Explicit, unconditional — bypasses the archive policy entirely, since a
   * manual request is a human decision, not an automatic one. */
  async archiveMemory(id: string): Promise<MemoryDto> {
    try {
      return toMemoryDto(await this.repo.archive(id));
    } catch (err) {
      if (isPrismaNotFound(err)) {
        throw new NotFoundError('MEMORY_NOT_FOUND', 'Memory not found.');
      }
      throw err;
    }
  }

  async restoreMemory(id: string): Promise<MemoryDto> {
    try {
      return toMemoryDto(await this.repo.restore(id));
    } catch (err) {
      if (isPrismaNotFound(err)) {
        throw new NotFoundError('MEMORY_NOT_FOUND', 'Memory not found.');
      }
      throw err;
    }
  }

  async getStats(): Promise<LifecycleStats> {
    return this.repo.getLifecycleStats();
  }

  /**
   * Decays nothing in storage — `strength` only ever changes via reinforcement.
   * This method only ever *reads* strength/importance/dates and *writes*
   * `status = ARCHIVED` for memories that cross the policy threshold, which is
   * what makes running it repeatedly with no time progression a no-op: the
   * inputs to the archive decision (strength, lastAccessedAt, createdAt)
   * never change as a side effect of this method itself.
   */
  async runMaintenance(): Promise<LifecycleMaintenanceResult> {
    const now = new Date();
    const candidates = await this.repo.findActiveForLifecycle();

    let archived = 0;
    let skipped = 0;

    for (let i = 0; i < candidates.length; i += this.config.batchSize) {
      const batch = candidates.slice(i, i + this.config.batchSize);
      const toArchive: string[] = [];

      for (const memory of batch) {
        const referenceDate = getLifecycleReferenceDate(memory);
        const ageInDays = calculateMemoryAgeDays(referenceDate, now);
        const effectiveStrength = calculateEffectiveStrength(
          memory.strength,
          ageInDays,
          this.config.decayDays,
        );

        if (shouldArchive(memory, effectiveStrength, ageInDays, this.config)) {
          toArchive.push(memory.id);
        } else {
          skipped++;
        }
      }

      if (toArchive.length > 0) {
        archived += await this.repo.archiveMany(toArchive);
      }
    }

    // Maintenance never reinforces — reinforcement only happens via actual
    // retrieval (recordAccessAndReinforce above), a separate code path.
    return { processed: candidates.length, reinforced: 0, archived, skipped };
  }
}
