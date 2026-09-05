import type { MemoryRelationshipType as PrismaRelationshipType } from '../../prisma-client.js';

/** Relationship types the conflict-analysis LLM is allowed to choose. CONTRADICTS
 * is deliberately not a choice here — per the spec, we model the final
 * actionable outcome (supersede/refine/coexist) rather than a bare label. */
export const LLM_RELATIONSHIP_TYPES = ['supersedes', 'refines', 'coexists'] as const;
export type LLMRelationshipType = (typeof LLM_RELATIONSHIP_TYPES)[number];

/** All relationship types that can exist in storage — adds CONSOLIDATES, which
 * only the consolidation flow creates (never an LLM conflict-analysis choice). */
export const RELATIONSHIP_TYPES = [...LLM_RELATIONSHIP_TYPES, 'consolidates'] as const;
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
