import { z } from 'zod';
import { memoryResponseSchema, memoryTypeSchema } from '../memories/memory.schema.js';

export const conversationRoleSchema = z.enum(['user', 'assistant', 'system']);

export const conversationMessageSchema = z.object({
  role: conversationRoleSchema,
  content: z
    .string()
    .trim()
    .min(1, 'content must not be empty or whitespace-only')
    .max(4_000, 'content must be at most 4,000 characters'),
});

export const conversationInputSchema = z.object({
  conversation: z.array(conversationMessageSchema).min(1, 'conversation cannot be empty'),
});

export const extractedMemorySchema = z.object({
  memoryType: memoryTypeSchema,
  content: z
    .string()
    .trim()
    .min(1, 'content must not be empty or whitespace-only')
    .max(10_000, 'content must be at most 10,000 characters'),
  importance: z.number().min(0).max(1),
  confidence: z.number().min(0).max(1),
  reason: z.string().trim().min(1, 'reason must not be empty'),
});

export const extractionResultSchema = z.object({
  memories: z.array(extractedMemorySchema),
});

export const extractResponseSchema = z.object({
  memories: z.array(extractedMemorySchema),
});

export const skippedCandidateSchema = z.object({
  content: z.string(),
  reason: z.string(),
});

export const extractAndSaveResponseSchema = z.object({
  created: z.array(memoryResponseSchema),
  skipped: z.array(skippedCandidateSchema),
});

export type ConversationRole = z.infer<typeof conversationRoleSchema>;
export type ConversationMessage = z.infer<typeof conversationMessageSchema>;
export type ConversationInput = z.infer<typeof conversationInputSchema>;
export type ExtractedMemory = z.infer<typeof extractedMemorySchema>;
export type ExtractionResult = z.infer<typeof extractionResultSchema>;
export type SkippedCandidate = z.infer<typeof skippedCandidateSchema>;
