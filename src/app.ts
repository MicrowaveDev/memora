import Fastify, { LogController } from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import { Prisma } from './prisma-client.js';
import type { Env } from './config/env.js';
import prismaPlugin from './plugins/prisma.js';
import { AppError } from './common/errors/app-error.js';
import healthRoutes from './health/health.routes.js';
import proxyRoutes from './modules/proxy/proxy.routes.js';
import { OpenAIProvider } from './modules/memory-formation/openai-provider.js';
import type { LLMProvider } from './modules/memory-formation/llm-provider.js';
import { OpenAIEmbeddingProvider } from './modules/embeddings/openai-embedding.provider.js';
import type { EmbeddingProvider } from './modules/embeddings/embedding.provider.js';
import { rankingWeightsFromEnv } from './modules/memories/ranking/ranking.config.js';
import { lifecycleConfigFromEnv } from './modules/memories/lifecycle/lifecycle.config.js';
import interviewRoutes from './modules/interview/interview.routes.js';

export interface BuildAppDeps {
  llmProvider?: LLMProvider;
  embeddingProvider?: EmbeddingProvider;
}

export async function buildApp(env: Env, deps: BuildAppDeps = {}) {
  const app = Fastify({
    logger: { level: env.LOG_LEVEL },
    logController: new LogController({ disableRequestLogging: env.INTERVIEW_MODE || env.MATERIALS_MODE }),
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(prismaPlugin, { databaseUrl: env.DATABASE_URL });

  app.setErrorHandler((err, req, reply) => {
    if (env.INTERVIEW_MODE || env.MATERIALS_MODE) {
      // Prepared content and provider/SQL diagnostics must never enter HTTP logs.
      const statusCode = err && typeof err === 'object' && 'statusCode' in err ? err.statusCode : undefined;
      const code = err instanceof AppError ? err.code
        : hasZodFastifySchemaValidationErrors(err) || statusCode === 400 ? 'VALIDATION_ERROR'
          : statusCode === 413 ? 'PAYLOAD_TOO_LARGE' : 'INTERNAL_ERROR';
      const status = err instanceof AppError ? err.statusCode
        : code === 'VALIDATION_ERROR' ? 400 : code === 'PAYLOAD_TOO_LARGE' ? 413 : 500;
      return reply.code(status).send({ error: { code, message: err instanceof AppError
        ? err.message : (env.MATERIALS_MODE ? 'Materials request could not be completed.' : 'Interview request could not be completed.') } });
    }
    if (hasZodFastifySchemaValidationErrors(err)) {
      req.log.warn({ validation: err.validation }, 'validation failed');
      return reply.code(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: err.validation
            .map((issue) => `${issue.instancePath.replace(/^\//, '') || 'body'}: ${issue.message}`)
            .join('; '),
        },
      });
    }

    if (err instanceof AppError) {
      return reply.code(err.statusCode).send({
        error: { code: err.code, message: err.message },
      });
    }

    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      req.log.error({ err }, 'database error');
      return reply.code(500).send({
        error: { code: 'DATABASE_ERROR', message: 'A database error occurred.' },
      });
    }

    req.log.error({ err }, 'unexpected error');
    return reply.code(500).send({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' },
    });
  });

  app.setNotFoundHandler((_req, reply) => {
    reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Route not found.' } });
  });

  const llmProvider =
    deps.llmProvider ?? new OpenAIProvider({ apiKey: env.LLM_API_KEY, model: env.LLM_MODEL });
  const embeddingProvider =
    deps.embeddingProvider ??
    new OpenAIEmbeddingProvider({ apiKey: env.EMBEDDING_API_KEY, model: env.EMBEDDING_MODEL, verifyModel: env.MATERIALS_MODE });
  const embeddingDimensions = env.EMBEDDING_DIMENSIONS;
  const rankingWeights = rankingWeightsFromEnv(env);
  const lifecycleConfig = lifecycleConfigFromEnv(env);

  await app.register(healthRoutes, { privateDiagnostics: env.INTERVIEW_MODE || env.MATERIALS_MODE });
  if (env.MATERIALS_MODE) {
    try {
      const { default: materialsRoutes } = await import('./modules/materials/materials.routes.js');
      await app.register(materialsRoutes, { env, embeddingProvider, rankingWeights, lifecycleConfig });
    } catch (error) {
      await app.close();
      throw error;
    }
    return app;
  }
  if (env.INTERVIEW_MODE) {
    try {
      await app.register(interviewRoutes, { prefix: '/v1', embeddingProvider,
        embeddingModel: env.EMBEDDING_MODEL, cutoff: env.INTERVIEW_MIN_SIMILARITY,
        rankingWeights, recencyDecayDays: env.MEMORY_RECENCY_DECAY_DAYS, lifecycleConfig });
    } catch (error) {
      await app.close();
      throw error;
    }
    return app;
  }
  await app.register(proxyRoutes, {
    prefix: '/v1',
    llmProvider,
    embeddingProvider,
    embeddingDimensions,
    rankingWeights,
    candidateLimit: env.MEMORY_CANDIDATE_LIMIT,
    recencyDecayDays: env.MEMORY_RECENCY_DECAY_DAYS,
    lifecycleConfig,
    conflictCandidateLimit: env.MEMORY_CONFLICT_CANDIDATE_LIMIT,
    conflictConfidenceThreshold: env.MEMORY_CONFLICT_CONFIDENCE_THRESHOLD,
    proxyConfig: {
      upstreamBaseUrl: env.PROXY_UPSTREAM_BASE_URL,
      summaryTriggerChars: env.CONVERSATION_SUMMARY_TRIGGER_CHARS,
      keepRecentMessages: env.CONVERSATION_KEEP_RECENT_MESSAGES,
      recallLimit: env.PROXY_RECALL_LIMIT,
    },
  });

  return app;
}
