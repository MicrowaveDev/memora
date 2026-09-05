import { z } from 'zod';
import { relationshipTypeSchema } from '../conflicts/conflict.schema.js';
import { memoryOriginSchema, memoryStatusSchema, memoryTypeSchema } from '../memories/memory.schema.js';

export const MIN_GRAPH_DEPTH = 1;
export const MAX_GRAPH_DEPTH = 5;
export const DEFAULT_GRAPH_DEPTH = 2;

export const MIN_GRAPH_NODES = 1;
export const MAX_GRAPH_NODES = 200;
export const DEFAULT_GRAPH_NODES = 50;

export const graphQuerySchema = z.object({
  depth: z.coerce.number().int().min(MIN_GRAPH_DEPTH).max(MAX_GRAPH_DEPTH).default(DEFAULT_GRAPH_DEPTH),
  maxNodes: z.coerce.number().int().min(MIN_GRAPH_NODES).max(MAX_GRAPH_NODES).default(DEFAULT_GRAPH_NODES),
});
export type GraphQuery = z.infer<typeof graphQuerySchema>;

export const relatedQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(10),
});
export type RelatedQuery = z.infer<typeof relatedQuerySchema>;

const graphNodeSchema = z.object({
  id: z.string().uuid(),
  memoryType: memoryTypeSchema,
  content: z.string(),
  importance: z.number(),
  confidence: z.number(),
  status: memoryStatusSchema,
  origin: memoryOriginSchema,
});

const graphRelationshipSchema = z.object({
  id: z.string().uuid(),
  sourceMemoryId: z.string().uuid(),
  targetMemoryId: z.string().uuid(),
  relationshipType: relationshipTypeSchema,
  confidence: z.number(),
  reason: z.string(),
});

export const graphResponseSchema = z.object({
  rootMemoryId: z.string().uuid(),
  depth: z.number().int(),
  nodes: z.array(graphNodeSchema),
  relationships: z.array(graphRelationshipSchema),
});

export const relatedMemoriesResponseSchema = z.object({
  memoryId: z.string().uuid(),
  relatedMemories: z.array(
    z.object({
      memory: z.object({
        id: z.string().uuid(),
        content: z.string(),
        memoryType: memoryTypeSchema,
      }),
      relationship: z.object({
        type: relationshipTypeSchema,
        confidence: z.number(),
        reason: z.string(),
      }),
    }),
  ),
});
