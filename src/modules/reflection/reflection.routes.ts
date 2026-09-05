import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ReflectionController } from './reflection.controller.js';
import { ReflectionAnalyzer } from './reflection.analyzer.js';
import { ReflectionRepository } from './reflection.repository.js';
import { ReflectionService } from './reflection.service.js';
import { reflectRequestSchema, reflectionResponseSchema } from './reflection.schema.js';
import { GraphRepository } from '../graph/graph.repository.js';
import { GraphService } from '../graph/graph.service.js';
import { MemoryRepository } from '../memories/memory.repository.js';
import { errorResponseSchema } from '../memories/memory.schema.js';
import type { EmbeddingProvider } from '../embeddings/embedding.provider.js';
import type { LLMProvider } from '../memory-formation/llm-provider.js';

export interface ReflectionRouteOptions {
  llmProvider: LLMProvider;
  embeddingProvider: EmbeddingProvider;
  embeddingDimensions: number;
}

const reflectionRoutes: FastifyPluginAsync<ReflectionRouteOptions> = async (app: FastifyInstance, opts) => {
  const memoryRepo = new MemoryRepository(app.prisma);
  const graphService = new GraphService(memoryRepo, new GraphRepository(app.prisma));
  const service = new ReflectionService(
    memoryRepo,
    new ReflectionRepository(app.prisma),
    new ReflectionAnalyzer(opts.llmProvider),
    opts.embeddingProvider,
    opts.embeddingDimensions,
    graphService,
  );
  const controller = new ReflectionController(service);

  const server = app.withTypeProvider<ZodTypeProvider>();

  server.post('/memories/reflect', {
    schema: {
      tags: ['memories', 'reflection'],
      summary: 'Derive a higher-level LLM_DERIVED reflection from a bounded set of USER_STATED memories',
      body: reflectRequestSchema,
      response: {
        200: reflectionResponseSchema,
        201: reflectionResponseSchema,
        400: errorResponseSchema,
        404: errorResponseSchema,
        502: errorResponseSchema,
      },
    },
    handler: controller.reflect,
  });
};

export default reflectionRoutes;
