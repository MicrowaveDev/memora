import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { errorResponseSchema } from '../memories/memory.schema.js';
import { MemoryRepository } from '../memories/memory.repository.js';
import { MemoryService } from '../memories/memory.service.js';
import { ConflictAnalyzer } from '../conflicts/conflict.analyzer.js';
import { ConflictRepository } from '../conflicts/conflict.repository.js';
import { ConflictService } from '../conflicts/conflict.service.js';
import { MemoryFormationController } from './memory-formation.controller.js';
import { MemoryFormationService } from './memory-formation.service.js';
import { MemoryExtractor } from './memory-extractor.js';
import type { LLMProvider } from './llm-provider.js';
import type { EmbeddingProvider } from '../embeddings/embedding.provider.js';
import {
  conversationInputSchema,
  extractAndSaveResponseSchema,
  extractResponseSchema,
} from './extraction.schema.js';

export interface MemoryFormationRouteOptions {
  llmProvider: LLMProvider;
  embeddingProvider: EmbeddingProvider;
  embeddingDimensions: number;
  conflictCandidateLimit: number;
  conflictConfidenceThreshold: number;
}

const memoryFormationRoutes: FastifyPluginAsync<MemoryFormationRouteOptions> = async (
  app: FastifyInstance,
  opts,
) => {
  const extractor = new MemoryExtractor(opts.llmProvider);
  const memoryRepo = new MemoryRepository(app.prisma);
  const memoryService = new MemoryService(memoryRepo);
  const conflictService = new ConflictService(
    memoryRepo,
    new ConflictRepository(app.prisma),
    new ConflictAnalyzer(opts.llmProvider),
    opts.embeddingProvider,
    opts.embeddingDimensions,
    opts.conflictCandidateLimit,
    opts.conflictConfidenceThreshold,
  );
  const formationService = new MemoryFormationService(
    extractor,
    memoryService,
    opts.embeddingProvider,
    opts.embeddingDimensions,
    conflictService,
  );
  const controller = new MemoryFormationController(formationService);

  const server = app.withTypeProvider<ZodTypeProvider>();

  server.post('/extract', {
    schema: {
      tags: ['memory-formation'],
      summary: 'Extract candidate memories from a conversation without persisting them',
      body: conversationInputSchema,
      response: {
        200: extractResponseSchema,
        400: errorResponseSchema,
        502: errorResponseSchema,
      },
    },
    handler: controller.extract,
  });

  server.post('/extract-and-save', {
    schema: {
      tags: ['memory-formation'],
      summary: 'Extract candidate memories from a conversation and persist the non-duplicate ones',
      body: conversationInputSchema,
      response: {
        200: extractAndSaveResponseSchema,
        400: errorResponseSchema,
        502: errorResponseSchema,
      },
    },
    handler: controller.extractAndSave,
  });
};

export default memoryFormationRoutes;
