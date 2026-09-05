import { z } from 'zod';

export const MEMORY_TYPES = ['semantic', 'episodic', 'procedural'] as const;
export const MEMORY_STATUSES = ['active', 'archived', 'superseded'] as const;
// Phase 7: who/what asserted this memory. Not settable via the public create/
// update APIs — only internal code paths (reflection) may produce LLM_DERIVED,
// so this invariant can't be bypassed by a caller. See README "Memory Origin".
export const MEMORY_ORIGINS = ['user_stated', 'llm_derived'] as const;

export const memoryTypeSchema = z.enum(MEMORY_TYPES);
export const memoryStatusSchema = z.enum(MEMORY_STATUSES);
export const memoryOriginSchema = z.enum(MEMORY_ORIGINS);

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
  // Defaults to active — archived memories are opt-in via ?status=archived,
  // never mixed in by default (see also: search, which always excludes them).
  status: memoryStatusSchema.default('active'),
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
  // Lifecycle (Phase 5) — see README for how these differ from importance/confidence.
  accessCount: z.number().int(),
  lastAccessedAt: z.string().datetime().nullable(),
  strength: z.number(),
  status: memoryStatusSchema,
  // Phase 7: user_stated (default, every Phase 1-6 memory) vs llm_derived
  // (a Phase 7 reflection) — see README "Memory Origin".
  origin: memoryOriginSchema,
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
  // Phase 3, kept for backward compatibility: filters on raw semantic (vector)
  // similarity, applied during semantic candidate retrieval.
  minSimilarity: z.number().min(0).max(1).optional(),
  // Phase 4: filters on the final blended hybrid ranking score, applied after
  // all ranking signals (semantic, keyword, importance, confidence, recency)
  // are combined. Distinct from minSimilarity above.
  minScore: z.number().min(0).max(1).optional(),
  includeScores: z.boolean().default(false),
});

export const scoreBreakdownSchema = z.object({
  semantic: z.number(),
  keyword: z.number(),
  importance: z.number(),
  confidence: z.number(),
  recency: z.number(),
});

export const memorySearchResultSchema = memoryResponseSchema.extend({
  // Raw semantic similarity, kept for Phase 3 backward compatibility.
  similarity: z.number(),
  // Final blended hybrid ranking score (Phase 4) — this is what results are sorted by.
  score: z.number(),
  scoreBreakdown: scoreBreakdownSchema.optional(),
});

export const searchMemoriesResponseSchema = z.object({
  query: z.string(),
  memories: z.array(memorySearchResultSchema),
});

export const lifecycleStatsResponseSchema = z.object({
  active: z.number().int(),
  archived: z.number().int(),
  neverAccessed: z.number().int(),
  averageAccessCount: z.number(),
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
