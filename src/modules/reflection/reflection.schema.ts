import { z } from 'zod';
import { memoryResponseSchema } from '../memories/memory.schema.js';
import { DEFAULT_GRAPH_DEPTH, DEFAULT_GRAPH_NODES, MAX_GRAPH_DEPTH, MAX_GRAPH_NODES, MIN_GRAPH_DEPTH, MIN_GRAPH_NODES } from '../graph/graph.schema.js';

export const MIN_REFLECTION_SOURCES = 2;
export const MAX_REFLECTION_SOURCES = 20;

export const reflectRequestSchema = z
  .object({
    memoryIds: z.array(z.string().uuid()).min(1).max(MAX_REFLECTION_SOURCES),
    includeGraph: z.boolean().default(false),
    depth: z.coerce.number().int().min(MIN_GRAPH_DEPTH).max(MAX_GRAPH_DEPTH).default(DEFAULT_GRAPH_DEPTH),
    maxNodes: z.coerce.number().int().min(MIN_GRAPH_NODES).max(MAX_GRAPH_NODES).default(DEFAULT_GRAPH_NODES),
  })
  .superRefine((data, ctx) => {
    if (new Set(data.memoryIds).size !== data.memoryIds.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'duplicate memory ids are not allowed',
        path: ['memoryIds'],
      });
      return;
    }
    if (data.includeGraph) {
      if (data.memoryIds.length !== 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'exactly one seed memory id is required when includeGraph is true',
          path: ['memoryIds'],
        });
      }
    } else if (data.memoryIds.length < MIN_REFLECTION_SOURCES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `at least ${MIN_REFLECTION_SOURCES} memory ids are required`,
        path: ['memoryIds'],
      });
    }
  });

export type ReflectRequestInput = z.infer<typeof reflectRequestSchema>;

/** Raw structured output from the reflection LLM call — validated before the
 * application trusts any of it. Always wrapped in `reflection` (nullable) so
 * "no meaningful pattern" and "here is one" share a single, unambiguous shape
 * instead of two incompatible response shapes. */
export const reflectionLLMResultSchema = z.object({
  reflection: z
    .object({
      content: z
        .string()
        .trim()
        .min(1, 'content must not be empty or whitespace-only')
        .max(2_000, 'content must be at most 2,000 characters'),
      importance: z.number().min(0).max(1),
      confidence: z.number().min(0).max(1),
      reason: z.string().trim().min(1, 'reason must not be empty'),
      evidenceMemoryIds: z.array(z.string().uuid()).min(1, 'at least one evidence memory id is required'),
    })
    .nullable(),
  reason: z.string().trim().min(1).optional(),
});

export type ReflectionLLMResult = z.infer<typeof reflectionLLMResultSchema>;

export const reflectionResponseSchema = z.object({
  memory: memoryResponseSchema.nullable(),
  evidence: z.array(z.object({ id: z.string().uuid(), content: z.string() })),
  reason: z.string().optional(),
});
