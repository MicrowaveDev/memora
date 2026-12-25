import { z } from 'zod';

export const interviewSearchSchema = z.object({ query: z.string().trim().min(1).max(2000) }).strict();
export const interviewSearchResponseSchema = z.object({ snippets: z.array(z.object({
  questionNumber: z.number().int().min(1).max(8),
  text: z.string().max(2000), truncated: z.boolean(),
})).max(3) });
