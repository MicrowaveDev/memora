import { z } from 'zod';
import { memoryOriginSchema } from '../memories/memory.schema.js';

export const agentChatRequestSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, 'message must not be empty or whitespace-only')
    .max(4_000, 'message must be at most 4,000 characters'),
  debug: z.boolean().default(false),
});
export type AgentChatInput = z.infer<typeof agentChatRequestSchema>;

/** Raw structured output from the agent's response-generation LLM call —
 * reuses the existing LLMProvider/generateStructured contract, same as every
 * other LLM call in this codebase (no free-text completion path). */
export const agentResponseLLMSchema = z.object({
  response: z.string().trim().min(1, 'response must not be empty'),
});

const memoryUsedSchema = z.object({
  id: z.string().uuid(),
  content: z.string(),
  origin: memoryOriginSchema,
  score: z.number(),
});

const debugInfoSchema = z.object({
  memoriesRetrieved: z.number().int(),
  memoriesUsed: z.number().int(),
  memories: z.array(memoryUsedSchema),
});

export const agentChatResponseSchema = z.object({
  response: z.string(),
  memoriesUsed: z.array(memoryUsedSchema),
  debug: debugInfoSchema.optional(),
});
