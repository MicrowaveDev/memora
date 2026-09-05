import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { AgentController } from './agent.controller.js';
import { AgentService } from './agent.service.js';
import { agentChatRequestSchema, agentChatResponseSchema } from './agent.schema.js';
import { ConflictAnalyzer } from '../conflicts/conflict.analyzer.js';
import { ConflictRepository } from '../conflicts/conflict.repository.js';
import { ConflictService } from '../conflicts/conflict.service.js';
import { MemoryExtractor } from '../memory-formation/memory-extractor.js';
import { MemoryFormationService } from '../memory-formation/memory-formation.service.js';
import type { LLMProvider } from '../memory-formation/llm-provider.js';
import { MemoryRepository } from '../memories/memory.repository.js';
import { MemoryService } from '../memories/memory.service.js';
import { MemorySearchService } from '../memories/memory-search.service.js';
import { LifecycleService } from '../memories/lifecycle/lifecycle.service.js';
import type { LifecycleConfig } from '../memories/lifecycle/lifecycle.types.js';
import type { MemoryRankingWeights } from '../memories/ranking/ranking.types.js';
import { errorResponseSchema } from '../memories/memory.schema.js';
import type { EmbeddingProvider } from '../embeddings/embedding.provider.js';

export interface AgentRouteOptions {
  llmProvider: LLMProvider;
  embeddingProvider: EmbeddingProvider;
  embeddingDimensions: number;
  rankingWeights: MemoryRankingWeights;
  candidateLimit: number;
  recencyDecayDays: number;
  lifecycleConfig: LifecycleConfig;
  conflictCandidateLimit: number;
  conflictConfidenceThreshold: number;
  recallLimit: number;
}

/**
 * Wires the demo agent from the exact same building blocks the memory and
 * memory-formation route plugins already use — no second search pipeline,
 * no second extraction pipeline, just another consumer of them. Each route
 * plugin in this app builds its own dependency graph from `app.prisma` and
 * its own options rather than sharing instances across plugins; the agent
 * follows that same convention rather than introducing a shared container.
 */
const agentRoutes: FastifyPluginAsync<AgentRouteOptions> = async (app: FastifyInstance, opts) => {
  const memoryRepo = new MemoryRepository(app.prisma);
  const lifecycleService = new LifecycleService(memoryRepo, opts.lifecycleConfig);
  const searchService = new MemorySearchService(
    memoryRepo,
    opts.embeddingProvider,
    opts.embeddingDimensions,
    opts.rankingWeights,
    opts.candidateLimit,
    opts.recencyDecayDays,
    lifecycleService,
  );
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
    new MemoryExtractor(opts.llmProvider),
    new MemoryService(memoryRepo),
    opts.embeddingProvider,
    opts.embeddingDimensions,
    conflictService,
  );
  const agentService = new AgentService(searchService, formationService, opts.llmProvider, opts.recallLimit);
  const controller = new AgentController(agentService);

  const server = app.withTypeProvider<ZodTypeProvider>();

  server.post('/agent/chat', {
    schema: {
      tags: ['agent'],
      summary: 'Chat with the demo agent — recalls relevant memories, answers, then forms new memories',
      body: agentChatRequestSchema,
      response: {
        200: agentChatResponseSchema,
        400: errorResponseSchema,
        502: errorResponseSchema,
      },
    },
    handler: controller.chat,
  });
};

export default agentRoutes;
