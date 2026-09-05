import { z } from 'zod';
import { memoryResponseSchema, memoryTypeSchema } from '../memories/memory.schema.js';

export const MIN_CONSOLIDATION_MEMORIES = 2;
export const MAX_CONSOLIDATION_MEMORIES = 10;

export const consolidateMemoriesSchema = z.object({
  memoryIds: z
    .array(z.string().uuid())
    .min(MIN_CONSOLIDATION_MEMORIES, `at least ${MIN_CONSOLIDATION_MEMORIES} memory ids are required`)
    .max(MAX_CONSOLIDATION_MEMORIES, `at most ${MAX_CONSOLIDATION_MEMORIES} memories can be consolidated at once`),
});

/** Raw structured output from the consolidation LLM call — validated before
 * the application trusts any of it. */
export const consolidationLLMResultSchema = z.object({
  content: z
    .string()
    .trim()
    .min(1, 'content must not be empty or whitespace-only')
    .max(10_000, 'content must be at most 10,000 characters'),
  memoryType: memoryTypeSchema,
  importance: z.number().min(0).max(1),
  confidence: z.number().min(0).max(1),
  reason: z.string().trim().min(1),
});

export type ConsolidationLLMResult = z.infer<typeof consolidationLLMResultSchema>;

export const consolidationResponseSchema = z.object({
  memory: memoryResponseSchema,
  consolidatedFrom: z.array(z.string().uuid()),
});
