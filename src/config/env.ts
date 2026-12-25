import { z } from 'zod';

const WEIGHT_SUM_TOLERANCE = 0.01;

const envSchema = z
  .object({
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    PORT: z.coerce.number().int().positive().default(3000),
    HOST: z.string().optional(),
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    LLM_API_KEY: z.string().optional(),
    LLM_MODEL: z.string().default('gpt-4o-mini'),
    EMBEDDING_API_KEY: z.string().optional(),
    EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),
    EMBEDDING_DIMENSIONS: z.coerce.number().int().positive().default(1536),
    // Dedicated prepared-material service; never learns from live conversations.
    INTERVIEW_MODE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
    // No production default: calibrate with real embeddings before enabling search.
    INTERVIEW_MIN_SIMILARITY: z.preprocess((v) => typeof v === 'string' && !v.trim() ? undefined : v,
      z.coerce.number().min(0).max(1).optional()),
    MATERIALS_MODE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
    MATERIALS_MANAGEMENT_TOKEN: z.string().optional(),
    MATERIALS_SEARCH_TOKEN: z.string().optional(),
    MATERIALS_ORIGIN: z.string().optional(),
    MATERIALS_VIEWER_PASSWORD: z.string().optional(),
    MATERIALS_SESSION_SECRET: z.string().optional(),
    MATERIALS_MIN_SIMILARITY: z.preprocess((v) => typeof v === 'string' && !v.trim() ? undefined : v,
      z.coerce.number().min(0).max(1).optional()),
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
    // Working-memory (conversation) summarization. A session's stored turns are
    // folded into a rolling summary once they exceed CONVERSATION_SUMMARY_TRIGGER_CHARS,
    // always keeping the last CONVERSATION_KEEP_RECENT_MESSAGES turns verbatim.
    CONVERSATION_SUMMARY_TRIGGER_CHARS: z.coerce.number().int().positive().default(8000),
    CONVERSATION_KEEP_RECENT_MESSAGES: z.coerce.number().int().min(1).max(100).default(6),
    // OpenAI-compatible proxy (POST /v1/chat/completions). Upstream is the real
    // provider the proxy forwards to; the caller's own key rides through in the
    // Authorization header. Reuses the CONVERSATION_* thresholds for summarization.
    PROXY_UPSTREAM_BASE_URL: z.string().min(1).default('https://api.openai.com/v1'),
    PROXY_RECALL_LIMIT: z.coerce.number().int().min(0).max(20).default(5),
    // Auto-consolidation (opt-in cron: `pnpm memory:consolidate`). OFF by default.
    // Merges near-duplicate memories so the same fact isn't stored over and over.
    // SIMILARITY_THRESHOLD is the key safeguard — high means only true duplicates
    // merge, never distinct facts. MAX_GROUP_SIZE caps how many collapse into one.
    MEMORY_CONSOLIDATION_ENABLED: z
      .string()
      .default('false')
      .transform((v) => v.toLowerCase() === 'true'),
    MEMORY_CONSOLIDATION_SIMILARITY_THRESHOLD: z.coerce.number().min(0).max(1).default(0.9),
    MEMORY_CONSOLIDATION_MAX_GROUP_SIZE: z.coerce.number().int().min(2).max(10).default(3),
    MEMORY_CONSOLIDATION_MAX_GROUPS_PER_RUN: z.coerce.number().int().min(1).default(50),
    MEMORY_CONSOLIDATION_SCAN_LIMIT: z.coerce.number().int().min(1).max(5000).default(500),
  })
  .superRefine((data, ctx) => {
    if (data.INTERVIEW_MODE && data.EMBEDDING_DIMENSIONS !== 1536) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['EMBEDDING_DIMENSIONS'],
        message: 'Interview mode requires the existing 1536-dimensional database schema.' });
    }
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
