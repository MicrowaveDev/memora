import { z } from 'zod';

const WEIGHT_SUM_TOLERANCE = 0.01;

const envSchema = z
  .object({
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    PORT: z.coerce.number().int().positive().default(3000),
    HOST: z.string().default('0.0.0.0'),
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    LLM_API_KEY: z.string().optional(),
    LLM_MODEL: z.string().default('gpt-4o-mini'),
    EMBEDDING_API_KEY: z.string().optional(),
    EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),
    EMBEDDING_DIMENSIONS: z.coerce.number().int().positive().default(1536),
    MEMORY_SEMANTIC_WEIGHT: z.coerce.number().min(0).default(0.4),
    MEMORY_KEYWORD_WEIGHT: z.coerce.number().min(0).default(0.2),
    MEMORY_IMPORTANCE_WEIGHT: z.coerce.number().min(0).default(0.15),
    MEMORY_CONFIDENCE_WEIGHT: z.coerce.number().min(0).default(0.15),
    MEMORY_RECENCY_WEIGHT: z.coerce.number().min(0).default(0.1),
    MEMORY_CANDIDATE_LIMIT: z.coerce.number().int().min(1).max(500).default(20),
    MEMORY_RECENCY_DECAY_DAYS: z.coerce.number().positive().default(30),
    MEMORY_REINFORCEMENT_AMOUNT: z.coerce.number().positive().default(0.05),
    MEMORY_MAX_STRENGTH: z.coerce.number().positive().default(2.0),
    MEMORY_DECAY_DAYS: z.coerce.number().positive().default(30),
    MEMORY_ARCHIVE_AFTER_DAYS: z.coerce.number().positive().default(90),
    MEMORY_ARCHIVE_STRENGTH_THRESHOLD: z.coerce.number().min(0).max(1).default(0.25),
    MEMORY_IMPORTANCE_PROTECTION_THRESHOLD: z.coerce.number().min(0).max(1).default(0.8),
    MEMORY_LIFECYCLE_BATCH_SIZE: z.coerce.number().int().positive().default(100),
    MEMORY_CONFLICT_CANDIDATE_LIMIT: z.coerce.number().int().min(1).max(50).default(5),
    MEMORY_CONFLICT_CONFIDENCE_THRESHOLD: z.coerce.number().min(0).max(1).default(0.75),
    // How many memories the demo agent (Phase 8) recalls per chat turn — kept
    // small and separate from MEMORY_CANDIDATE_LIMIT (the internal ranking
    // candidate pool), since this is what actually gets sent to the LLM.
    AGENT_RECALL_LIMIT: z.coerce.number().int().min(1).max(20).default(5),
  })
  .superRefine((data, ctx) => {
    const sum =
      data.MEMORY_SEMANTIC_WEIGHT +
      data.MEMORY_KEYWORD_WEIGHT +
      data.MEMORY_IMPORTANCE_WEIGHT +
      data.MEMORY_CONFIDENCE_WEIGHT +
      data.MEMORY_RECENCY_WEIGHT;
    if (Math.abs(sum - 1) > WEIGHT_SUM_TOLERANCE) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `MEMORY_*_WEIGHT values must sum to ~1.0 (got ${sum.toFixed(3)})`,
        path: ['MEMORY_SEMANTIC_WEIGHT'],
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
    process.exit(1);
  }
  return parsed.data;
}
