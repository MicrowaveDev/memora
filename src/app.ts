import Fastify from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import {
  hasZodFastifySchemaValidationErrors,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import { Prisma } from './prisma-client.js';
import type { Env } from './config/env.js';
import prismaPlugin from './plugins/prisma.js';
import { AppError } from './common/errors/app-error.js';
import healthRoutes from './health/health.routes.js';
import memoryRoutes from './modules/memories/memory.routes.js';
import memoryFormationRoutes from './modules/memory-formation/memory-formation.routes.js';
import graphRoutes from './modules/graph/graph.routes.js';
import reflectionRoutes from './modules/reflection/reflection.routes.js';
import agentRoutes from './modules/agent/agent.routes.js';
import { OpenAIProvider } from './modules/memory-formation/openai-provider.js';
import type { LLMProvider } from './modules/memory-formation/llm-provider.js';
import { OpenAIEmbeddingProvider } from './modules/embeddings/openai-embedding.provider.js';
import type { EmbeddingProvider } from './modules/embeddings/embedding.provider.js';
import { rankingWeightsFromEnv } from './modules/memories/ranking/ranking.config.js';
import { lifecycleConfigFromEnv } from './modules/memories/lifecycle/lifecycle.config.js';

export interface BuildAppDeps {
  llmProvider?: LLMProvider;
  embeddingProvider?: EmbeddingProvider;
}

export async function buildApp(env: Env, deps: BuildAppDeps = {}) {
  const app = Fastify({
    logger: { level: env.LOG_LEVEL },
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(swagger, {
    openapi: {
      info: { title: 'Memora API', version: '0.1.0', description: 'Long-term memory engine for AI agents' },
    },
    transform: jsonSchemaTransform,
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  await app.register(prismaPlugin, { databaseUrl: env.DATABASE_URL });

  app.setErrorHandler((err, req, reply) => {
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
    new OpenAIEmbeddingProvider({ apiKey: env.EMBEDDING_API_KEY, model: env.EMBEDDING_MODEL });
  const embeddingDimensions = env.EMBEDDING_DIMENSIONS;
  const rankingWeights = rankingWeightsFromEnv(env);
  const lifecycleConfig = lifecycleConfigFromEnv(env);

  await app.register(healthRoutes);
  await app.register(memoryRoutes, {
    prefix: '/api/v1',
    embeddingProvider,
    embeddingDimensions,
    llmProvider,
    rankingWeights,
    candidateLimit: env.MEMORY_CANDIDATE_LIMIT,
    recencyDecayDays: env.MEMORY_RECENCY_DECAY_DAYS,
    lifecycleConfig,
    conflictCandidateLimit: env.MEMORY_CONFLICT_CANDIDATE_LIMIT,
    conflictConfidenceThreshold: env.MEMORY_CONFLICT_CONFIDENCE_THRESHOLD,
  });
  await app.register(memoryFormationRoutes, {
    prefix: '/api/v1/memory',
    llmProvider,
    embeddingProvider,
    embeddingDimensions,
    conflictCandidateLimit: env.MEMORY_CONFLICT_CANDIDATE_LIMIT,
    conflictConfidenceThreshold: env.MEMORY_CONFLICT_CONFIDENCE_THRESHOLD,
  });
  await app.register(graphRoutes, { prefix: '/api/v1' });
  await app.register(reflectionRoutes, {
    prefix: '/api/v1',
    llmProvider,
    embeddingProvider,
    embeddingDimensions,
  });
  await app.register(agentRoutes, {
    prefix: '/api/v1',
    llmProvider,
    embeddingProvider,
    embeddingDimensions,
    rankingWeights,
    candidateLimit: env.MEMORY_CANDIDATE_LIMIT,
    recencyDecayDays: env.MEMORY_RECENCY_DECAY_DAYS,
    lifecycleConfig,
    conflictCandidateLimit: env.MEMORY_CONFLICT_CANDIDATE_LIMIT,
    conflictConfidenceThreshold: env.MEMORY_CONFLICT_CONFIDENCE_THRESHOLD,
    recallLimit: env.AGENT_RECALL_LIMIT,
  });

  return app;
}
