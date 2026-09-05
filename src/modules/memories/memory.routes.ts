import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { MemoryController } from './memory.controller.js';
import { MemoryRepository } from './memory.repository.js';
import { MemoryService } from './memory.service.js';
import { MemorySearchService } from './memory-search.service.js';
import { LifecycleService } from './lifecycle/lifecycle.service.js';
import { ConflictAnalyzer } from '../conflicts/conflict.analyzer.js';
import { ConflictRepository } from '../conflicts/conflict.repository.js';
import { ConflictService } from '../conflicts/conflict.service.js';
import { ConsolidationRepository } from '../consolidation/consolidation.repository.js';
import { ConsolidationService } from '../consolidation/consolidation.service.js';
import type { EmbeddingProvider } from '../embeddings/embedding.provider.js';
import type { LLMProvider } from '../memory-formation/llm-provider.js';
import type { MemoryRankingWeights } from './ranking/ranking.types.js';
import type { LifecycleConfig } from './lifecycle/lifecycle.types.js';
import { consolidateMemoriesSchema, consolidationResponseSchema } from '../consolidation/consolidation.schema.js';
import { relationshipsListResponseSchema } from '../conflicts/conflict.schema.js';
import {
  createMemorySchema,
  errorResponseSchema,
  lifecycleStatsResponseSchema,
  listMemoriesQuerySchema,
  memoryIdParamSchema,
  memoryListResponseSchema,
  memoryResponseSchema,
  searchMemoriesResponseSchema,
  searchMemoriesSchema,
  updateMemorySchema,
} from './memory.schema.js';

export interface MemoryRouteOptions {
  embeddingProvider: EmbeddingProvider;
  embeddingDimensions: number;
  llmProvider: LLMProvider;
  rankingWeights: MemoryRankingWeights;
  candidateLimit: number;
  recencyDecayDays: number;
  lifecycleConfig: LifecycleConfig;
  conflictCandidateLimit: number;
  conflictConfidenceThreshold: number;
}

const memoryRoutes: FastifyPluginAsync<MemoryRouteOptions> = async (
  app: FastifyInstance,
  opts,
) => {
  const repo = new MemoryRepository(app.prisma);
  const service = new MemoryService(repo);
  const lifecycleService = new LifecycleService(repo, opts.lifecycleConfig);
  const searchService = new MemorySearchService(
    repo,
    opts.embeddingProvider,
    opts.embeddingDimensions,
    opts.rankingWeights,
    opts.candidateLimit,
    opts.recencyDecayDays,
    lifecycleService,
  );
  const conflictService = new ConflictService(
    repo,
    new ConflictRepository(app.prisma),
    new ConflictAnalyzer(opts.llmProvider),
    opts.embeddingProvider,
    opts.embeddingDimensions,
    opts.conflictCandidateLimit,
    opts.conflictConfidenceThreshold,
  );
  const consolidationService = new ConsolidationService(
    repo,
    new ConsolidationRepository(app.prisma),
    opts.llmProvider,
    opts.embeddingProvider,
    opts.embeddingDimensions,
  );
  const controller = new MemoryController(
    service,
    searchService,
    lifecycleService,
    conflictService,
    consolidationService,
  );

  const server = app.withTypeProvider<ZodTypeProvider>();

  server.post('/memories', {
    schema: {
      tags: ['memories'],
      summary: 'Create a memory',
      body: createMemorySchema,
      response: {
        201: memoryResponseSchema,
        400: errorResponseSchema,
      },
    },
    handler: controller.create,
  });

  server.post('/memories/search', {
    schema: {
      tags: ['memories'],
      summary: 'Hybrid (semantic + keyword) search over active memories',
      body: searchMemoriesSchema,
      response: {
        200: searchMemoriesResponseSchema,
        400: errorResponseSchema,
        502: errorResponseSchema,
      },
    },
    handler: controller.search,
  });

  server.post('/memories/consolidate', {
    schema: {
      tags: ['memories', 'conflicts'],
      summary: 'Consolidate several explicitly-selected active memories into one',
      body: consolidateMemoriesSchema,
      response: {
        201: consolidationResponseSchema,
        400: errorResponseSchema,
        404: errorResponseSchema,
        502: errorResponseSchema,
      },
    },
    handler: controller.consolidate,
  });

  server.get('/memories/lifecycle/stats', {
    schema: {
      tags: ['memories', 'lifecycle'],
      summary: 'Lifecycle statistics across all memories',
      response: {
        200: lifecycleStatsResponseSchema,
      },
    },
    handler: controller.lifecycleStats,
  });

  server.get('/memories/:id', {
    schema: {
      tags: ['memories'],
      summary: 'Get a memory by id',
      params: memoryIdParamSchema,
      response: {
        200: memoryResponseSchema,
        404: errorResponseSchema,
      },
    },
    handler: controller.get,
  });

  server.get('/memories', {
    schema: {
      tags: ['memories'],
      summary: 'List memories (active by default; ?status=archived|superseded to inspect others)',
      querystring: listMemoriesQuerySchema,
      response: {
        200: memoryListResponseSchema,
      },
    },
    handler: controller.list,
  });

  server.patch('/memories/:id', {
    schema: {
      tags: ['memories'],
      summary: 'Partially update a memory',
      params: memoryIdParamSchema,
      body: updateMemorySchema,
      response: {
        200: memoryResponseSchema,
        404: errorResponseSchema,
      },
    },
    handler: controller.update,
  });

  server.delete('/memories/:id', {
    schema: {
      tags: ['memories'],
      summary: 'Delete a memory',
      params: memoryIdParamSchema,
      response: {
        204: z.void(),
        404: errorResponseSchema,
      },
    },
    handler: controller.remove,
  });

  server.post('/memories/:id/archive', {
    schema: {
      tags: ['memories', 'lifecycle'],
      summary: 'Manually archive a memory (bypasses automatic archive policy)',
      params: memoryIdParamSchema,
      response: {
        200: memoryResponseSchema,
        404: errorResponseSchema,
      },
    },
    handler: controller.archive,
  });

  server.post('/memories/:id/restore', {
    schema: {
      tags: ['memories', 'lifecycle'],
      summary: 'Restore an archived or superseded memory to active',
      params: memoryIdParamSchema,
      response: {
        200: memoryResponseSchema,
        404: errorResponseSchema,
      },
    },
    handler: controller.restore,
  });

  server.get('/memories/:id/relationships', {
    schema: {
      tags: ['memories', 'conflicts'],
      summary: 'List relationships (incoming and outgoing) involving a memory',
      params: memoryIdParamSchema,
      response: {
        200: relationshipsListResponseSchema,
      },
    },
    handler: controller.relationships,
  });

  server.post('/memories/:id/resolve-conflicts', {
    schema: {
      tags: ['memories', 'conflicts'],
      summary: 'Manually trigger conflict analysis for an existing memory',
      params: memoryIdParamSchema,
      response: {
        200: z.object({ relationshipsCreated: z.number().int() }),
        404: errorResponseSchema,
        502: errorResponseSchema,
      },
    },
    handler: controller.resolveConflicts,
  });
};

export default memoryRoutes;
