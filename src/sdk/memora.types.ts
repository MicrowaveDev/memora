/**
 * Types the SDK exposes to callers. Deliberately independent of the server's
 * internal (Prisma-backed) types — this is what an external agent integrator
 * sees, and it should keep working even if server-internal types change shape,
 * as long as the JSON contract doesn't.
 */

export type MemoryType = 'semantic' | 'episodic' | 'procedural';
export type MemoryOrigin = 'user_stated' | 'llm_derived';
export type MemoryStatus = 'active' | 'archived' | 'superseded';

export interface ConversationMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface Memory {
  id: string;
  memoryType: MemoryType;
  content: string;
  importance: number;
  confidence: number;
  metadata: unknown;
  accessCount: number;
  lastAccessedAt: string | null;
  strength: number;
  status: MemoryStatus;
  origin: MemoryOrigin;
  createdAt: string;
  updatedAt: string;
}

export interface SkippedCandidate {
  content: string;
  reason: string;
}

export interface RememberRequest {
  conversation: ConversationMessage[];
}

export interface RememberResult {
  memories: Memory[];
  skipped: SkippedCandidate[];
}

export interface RecallRequest {
  query: string;
  limit?: number;
  memoryType?: MemoryType;
  minSimilarity?: number;
  minScore?: number;
}

/** A search hit, narrowed to what an agent integration actually needs — see
 * getMemory() for the full record if more fields (e.g. accessCount) matter. */
export interface RecallResult {
  id: string;
  content: string;
  memoryType: MemoryType;
  origin: MemoryOrigin;
  score: number;
  importance: number;
  confidence: number;
}

export interface ReflectRequest {
  memoryIds: string[];
  includeGraph?: boolean;
  depth?: number;
  maxNodes?: number;
}

export interface ReflectionEvidence {
  id: string;
  content: string;
}

export interface ReflectResult {
  memory: Memory | null;
  evidence: ReflectionEvidence[];
  reason?: string;
}

export interface RelatedMemory {
  memory: {
    id: string;
    content: string;
    memoryType: MemoryType;
  };
  relationship: {
    type: string;
    confidence: number;
    reason: string;
  };
}

export interface RelatedMemoriesResult {
  memoryId: string;
  relatedMemories: RelatedMemory[];
}
