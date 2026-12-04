import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { ProxyController } from './proxy.controller.js';
import { ProxyRepository } from './proxy.repository.js';
import { ProxyService } from './proxy.service.js';
import type { ProxyConfig } from './proxy.types.js';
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
import type { EmbeddingProvider } from '../embeddings/embedding.provider.js';

export interface ProxyRouteOptions {
  llmProvider: LLMProvider;
  embeddingProvider: EmbeddingProvider;
  embeddingDimensions: number;
  rankingWeights: MemoryRankingWeights;
  candidateLimit: number;
  recencyDecayDays: number;
  lifecycleConfig: LifecycleConfig;
  conflictCandidateLimit: number;
  conflictConfidenceThreshold: number;
  proxyConfig: ProxyConfig;
}

/**
 * OpenAI-compatible endpoint: POST /v1/chat/completions. A developer points
 * their OpenAI client's base_url at this and passes `x-memora-session-id`; memory
 * injection and saving happen transparently. Builds its own dependency graph from
 * app.prisma (same convention as the other route plugins) and reuses the existing
 * search + memory-formation pipelines — no second memory system.
 */
const proxyRoutes: FastifyPluginAsync<ProxyRouteOptions> = async (
  app: FastifyInstance,
  opts,
) => {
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
  const service = new ProxyService(
    new ProxyRepository(app.prisma),
    searchService,
    opts.llmProvider,
    formationService,
    opts.proxyConfig,
  );
  const controller = new ProxyController(service, opts.proxyConfig);

  // No body schema on purpose: the request is forwarded verbatim (tools,
  // temperature, response_format, …), so nothing may be stripped by validation.
  app.post('/chat/completions', controller.chatCompletions);
};

export default proxyRoutes;
