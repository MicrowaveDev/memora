import { z } from 'zod';
import { LLM_RELATIONSHIP_TYPES, RELATIONSHIP_TYPES } from './conflict.types.js';

export const llmRelationshipTypeSchema = z.enum(LLM_RELATIONSHIP_TYPES);
export const relationshipTypeSchema = z.enum(RELATIONSHIP_TYPES);

/** Raw structured output from the conflict-analysis LLM call — validated
 * before the application trusts any of it (see conflict.service.ts). */
export const conflictAnalysisResultSchema = z.object({
  relationships: z.array(
    z.object({
      existingMemoryId: z.string().uuid(),
      relationship: llmRelationshipTypeSchema,
      confidence: z.number().min(0).max(1),
      reason: z.string().trim().min(1),
    }),
  ),
});

export type ConflictAnalysisResult = z.infer<typeof conflictAnalysisResultSchema>;

export const relationshipResponseSchema = z.object({
  memoryId: z.string().uuid(),
  direction: z.enum(['outgoing', 'incoming']),
  type: relationshipTypeSchema,
  confidence: z.number(),
  reason: z.string(),
  createdAt: z.string().datetime(),
});

export const relationshipsListResponseSchema = z.object({
  relationships: z.array(relationshipResponseSchema),
});
