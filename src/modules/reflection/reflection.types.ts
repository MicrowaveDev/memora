import type { MemoryDto } from '../memories/memory.service.js';

export interface ReflectionSourceMemory {
  id: string;
  content: string;
}

export interface ReflectionEvidence {
  id: string;
  content: string;
}

export interface ReflectionOutcome {
  /** null when the model found no meaningful pattern — a valid, non-error
   * outcome (see README: "no reflection" beats an invented one). */
  memory: MemoryDto | null;
  evidence: ReflectionEvidence[];
  /** Present when memory is null: the model's stated reason for declining. */
  reason?: string;
}
