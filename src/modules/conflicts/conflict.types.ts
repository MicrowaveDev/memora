import type { MemoryRelationshipType as PrismaRelationshipType } from '../../prisma-client.js';

/** Relationship types the conflict-analysis LLM is allowed to choose. CONTRADICTS
 * is deliberately not a choice here — per the spec, we model the final
 * actionable outcome (supersede/refine/coexist) rather than a bare label. */
export const LLM_RELATIONSHIP_TYPES = ['supersedes', 'refines', 'coexists'] as const;
export type LLMRelationshipType = (typeof LLM_RELATIONSHIP_TYPES)[number];

/** All relationship types that can exist in storage — adds CONSOLIDATES and
 * DERIVED_FROM (Phase 7 reflection provenance), neither of which is ever an
 * LLM conflict-analysis choice; both are system-assigned when their owning
 * flow (consolidation, reflection) persists its result. This is the single
 * place the app-facing (lowercase) relationship type strings are defined —
 * the graph and reflection modules both reuse it rather than redefining it. */
export const RELATIONSHIP_TYPES = [...LLM_RELATIONSHIP_TYPES, 'consolidates', 'derived_from'] as const;
export type RelationshipType = (typeof RELATIONSHIP_TYPES)[number];

export const toDbRelationshipType = (type: RelationshipType): PrismaRelationshipType =>
  type.toUpperCase() as PrismaRelationshipType;

export const fromDbRelationshipType = (type: PrismaRelationshipType): RelationshipType =>
  type.toLowerCase() as RelationshipType;

export interface RelationshipCandidate {
  id: string;
  content: string;
  createdAt: Date;
}

export interface AcceptedRelationship {
  targetMemoryId: string;
  relationshipType: LLMRelationshipType;
  confidence: number;
  reason: string;
}

export interface RelationshipDto {
  memoryId: string;
  direction: 'outgoing' | 'incoming';
  type: RelationshipType;
  confidence: number;
  reason: string;
  createdAt: string;
}
