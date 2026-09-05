import type { Memory as PrismaMemory, MemoryRelationship as PrismaMemoryRelationship } from '../../prisma-client.js';

/** A memory as it appears in a graph response — no embedding, no raw
 * metadata, nothing that isn't useful for a caller (or future frontend
 * visualization) exploring the graph. */
export interface GraphNode {
  id: string;
  memoryType: string;
  content: string;
  importance: number;
  confidence: number;
  status: string;
  origin: string;
}

export interface GraphRelationshipDto {
  id: string;
  sourceMemoryId: string;
  targetMemoryId: string;
  relationshipType: string;
  confidence: number;
  reason: string;
}

export interface MemoryGraphResult {
  rootMemoryId: string;
  depth: number;
  nodes: GraphNode[];
  relationships: GraphRelationshipDto[];
}

export interface RelatedMemoryDto {
  memory: {
    id: string;
    content: string;
    memoryType: string;
  };
  relationship: {
    type: string;
    confidence: number;
    reason: string;
  };
}

export interface RelatedMemoriesResult {
  memoryId: string;
  relatedMemories: RelatedMemoryDto[];
}

/** The subset of Memory fields the graph/related-memory logic actually needs —
 * both endpoints work fine off the plain Prisma-typed row (no Unsupported
 * embedding column involved), so no raw-SQL row type is needed here. */
export type GraphMemoryRow = PrismaMemory;
export type GraphRelationshipRow = PrismaMemoryRelationship;
