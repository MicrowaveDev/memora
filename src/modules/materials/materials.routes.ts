import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { AppError } from '../../common/errors/app-error.js';
import type { Env } from '../../config/env.js';
import type { EmbeddingProvider } from '../embeddings/embedding.provider.js';
import { MemoryRepository } from '../memories/memory.repository.js';
import { MemorySearchService } from '../memories/memory-search.service.js';
import { LifecycleService } from '../memories/lifecycle/lifecycle.service.js';
import type { MemoryRankingWeights } from '../memories/ranking/ranking.types.js';
import type { LifecycleConfig } from '../memories/lifecycle/lifecycle.types.js';
import libraryRoutes from './library.routes.js';
import { materialsAuth } from './materials.auth.js';
import { MaterialsRepository } from './materials.repository.js';
import { MaterialsService } from './materials.service.js';
import {
  deleteMaterial,
  materialKey,
  materialsQuery,
  putMaterial,
  uploadLimit,
} from './materials.schema.js';

interface Options {
  env: Env;
  embeddingProvider: EmbeddingProvider;
  rankingWeights: MemoryRankingWeights;
  lifecycleConfig: LifecycleConfig;
}

async function bounded<T>(
  reply: FastifyReply,
  ms: number,
  work: (signal: AbortSignal) => Promise<T>,
) {
  const controller = new AbortController();
  const timeout = new AppError(
    504,
    'MATERIALS_TIMEOUT',
    'Request timed out. Read the current revision before retrying a write.',
  );
  let rejectAbort: (error: Error) => void = () => {};
  const aborted = new Promise<never>((_, reject) => {
    rejectAbort = reject;
  });
  const abort = () => {
    controller.abort(timeout);
    rejectAbort(timeout);
  };
  const close = () => {
    if (!reply.raw.writableEnded) abort();
  };
  const timer = setTimeout(abort, ms);
  reply.raw.once('close', close);
  try {
    return await Promise.race([work(controller.signal), aborted]);
  } finally {
    clearTimeout(timer);
    reply.raw.off('close', close);
  }
}

const materialsRoutes: FastifyPluginAsync<Options> = async (app, opts) => {
  const { env, embeddingProvider, rankingWeights, lifecycleConfig } = opts;
  if (env.INTERVIEW_MODE || env.EMBEDDING_DIMENSIONS !== 1536) {
    throw new Error('Materials mode requires 1536 dimensions and exclusive service mode.');
  }
  const auth = materialsAuth(env.MATERIALS_MANAGEMENT_TOKEN, env.MATERIALS_SEARCH_TOKEN);
  const memory = new MemoryRepository(app.prisma);
  const service = new MaterialsService(
    new MaterialsRepository(app.prisma),
    embeddingProvider,
    env.EMBEDDING_MODEL,
    new MemorySearchService(
      memory,
      embeddingProvider,
      1536,
      rankingWeights,
      20,
      env.MEMORY_RECENCY_DECAY_DAYS,
      new LifecycleService(memory, lifecycleConfig),
    ),
  );
  app.addHook('onSend', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
  });
  await app.register(libraryRoutes, { env });
  const manage = {
    onRequest: async (request: { headers: { authorization?: string } }) =>
      auth.require(request.headers.authorization, 'management'),
  };

  app.get('/api/materials', manage, () => service.list());
  app.get<{ Params: { key: string } }>('/api/materials/:key', manage, (request) => {
    const key = materialKey.safeParse(request.params.key);
    if (!key.success) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid document key.');
    return service.get(key.data);
  });
  app.put<{ Params: { key: string } }>(
    '/api/materials/:key',
    { ...manage, bodyLimit: uploadLimit },
    async (request, reply) => {
      const input = putMaterial.safeParse(request.body);
      if (!input.success) {
        const field = input.error.issues[0]?.path.join('.') || 'body';
        throw new AppError(400, 'VALIDATION_ERROR', `Invalid material upload at ${field}.`);
      }
      if (input.data.document.key !== request.params.key) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Path and document keys must match.');
      }
      return bounded(reply, 60000, (signal) =>
        service.put(input.data.document, input.data.expectedRevision, signal),
      );
    },
  );
  app.delete<{ Params: { key: string } }>(
    '/api/materials/:key',
    { ...manage, bodyLimit: 1024 },
    (request) => {
      const key = materialKey.safeParse(request.params.key);
      const input = deleteMaterial.safeParse(request.body);
      if (!key.success || !input.success)
        throw new AppError(400, 'VALIDATION_ERROR', 'Invalid key or revision.');
      return service.remove(key.data, input.data.expectedRevision);
    },
  );
  app.post(
    '/v1/materials/search',
    {
      bodyLimit: 16000,
      onRequest: async (request) => auth.require(request.headers.authorization, 'search'),
    },
    (request, reply) => {
      const input = materialsQuery.safeParse(request.body);
      if (!input.success) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid search query.');
      const cutoff = env.MATERIALS_MIN_SIMILARITY;
      if (cutoff === undefined)
        throw new AppError(
          503,
          'SEARCH_NOT_CALIBRATED',
          'Set a calibrated materials similarity cutoff.',
        );
      return bounded(reply, 1000, (signal) => service.search(input.data.query, cutoff, signal));
    },
  );
};

export default materialsRoutes;
