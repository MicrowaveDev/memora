import { z } from 'zod';

export const MEMORY_TYPES = ['semantic', 'episodic', 'procedural'] as const;

export const memoryTypeSchema = z.enum(MEMORY_TYPES);

export const createMemorySchema = z.object({
  memoryType: memoryTypeSchema,
  content: z
    .string()
    .trim()
    .min(1, 'content must not be empty or whitespace-only')
    .max(10_000, 'content must be at most 10,000 characters'),
  importance: z.number().min(0).max(1).default(0.5),
  confidence: z.number().min(0).max(1).default(1.0),
  metadata: z.record(z.unknown()).nullable().optional(),
});

export const updateMemorySchema = z
  .object({
    memoryType: memoryTypeSchema,
    content: z
      .string()
      .trim()
      .min(1, 'content must not be empty or whitespace-only')
      .max(10_000, 'content must be at most 10,000 characters'),
    importance: z.number().min(0).max(1),
    confidence: z.number().min(0).max(1),
    metadata: z.record(z.unknown()).nullable(),
  })
  .partial();

export const listMemoriesQuerySchema = z.object({
  memoryType: memoryTypeSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const memoryIdParamSchema = z.object({
  id: z.string().uuid('id must be a valid UUID'),
});

export const memoryResponseSchema = z.object({
  id: z.string().uuid(),
  memoryType: memoryTypeSchema,
  content: z.string(),
  importance: z.number(),
  confidence: z.number(),
  metadata: z.record(z.unknown()).nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const memoryListResponseSchema = z.object({
  items: z.array(memoryResponseSchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

export const searchMemoriesSchema = z.object({
  query: z.string().trim().min(1, 'query must not be empty or whitespace-only'),
  limit: z.number().int().min(1).max(50).default(5),
  memoryType: memoryTypeSchema.optional(),
  minSimilarity: z.number().min(0).max(1).optional(),
});

export const memorySearchResultSchema = memoryResponseSchema.extend({
  similarity: z.number(),
});

export const searchMemoriesResponseSchema = z.object({
  query: z.string(),
  memories: z.array(memorySearchResultSchema),
});

export const errorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
});

export type CreateMemoryInput = z.infer<typeof createMemorySchema>;
export type UpdateMemoryInput = z.infer<typeof updateMemorySchema>;
export type ListMemoriesQuery = z.infer<typeof listMemoriesQuerySchema>;
export type SearchMemoriesInput = z.infer<typeof searchMemoriesSchema>;
