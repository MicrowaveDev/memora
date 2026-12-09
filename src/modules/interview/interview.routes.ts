import type { FastifyPluginAsync } from 'fastify';
import { InterviewNotConfiguredError, InterviewTimeoutError } from '../../common/errors/app-error.js';
import { InterviewRepository } from './interview.repository.js';
import { interviewSearchSchema, interviewSearchResponseSchema } from './interview.schema.js';
import { searchInterview } from './interview-search.js';
import { MemorySearchService } from '../memories/memory-search.service.js';
import { MemoryRepository } from '../memories/memory.repository.js';
import { LifecycleService } from '../memories/lifecycle/lifecycle.service.js';
import type { EmbeddingProvider } from '../embeddings/embedding.provider.js';
import type { MemoryRankingWeights } from '../memories/ranking/ranking.types.js';
import type { LifecycleConfig } from '../memories/lifecycle/lifecycle.types.js';

interface Options {
  embeddingProvider: EmbeddingProvider; embeddingModel: string; cutoff?: number;
  rankingWeights: MemoryRankingWeights; recencyDecayDays: number; lifecycleConfig: LifecycleConfig;
}

const interviewRoutes: FastifyPluginAsync<Options> = async (app, opts) => {
  const count = await new InterviewRepository(app.prisma).assertDedicated(opts.embeddingModel);
  const repo = new MemoryRepository(app.prisma);
  const search = new MemorySearchService(repo, opts.embeddingProvider, 1536, opts.rankingWeights,
    20, opts.recencyDecayDays, new LifecycleService(repo, opts.lifecycleConfig));

  app.post('/interview/search', { bodyLimit: 16000, schema: {
    body: interviewSearchSchema, response: { 200: interviewSearchResponseSchema },
  } }, async (request, reply) => {
    if (!count || opts.cutoff === undefined) throw new InterviewNotConfiguredError();
    const { query } = interviewSearchSchema.parse(request.body);
    const controller = new AbortController();
    const timeoutError = new InterviewTimeoutError();
    let rejectAbort: (reason: unknown) => void = () => {};
    const aborted = new Promise<never>((_, reject) => { rejectAbort = reject; });
    const abort = () => { controller.abort(timeoutError); rejectAbort(timeoutError); };
    const disconnected = () => { if (!reply.raw.writableEnded) abort(); };
    reply.raw.once('close', disconnected);
    const timer = setTimeout(abort, 1000);
    try {
      return await Promise.race([searchInterview(search, query, opts.cutoff, controller.signal), aborted]);
    } finally {
      clearTimeout(timer);
      reply.raw.off('close', disconnected);
    }
  });
};

export default interviewRoutes;
