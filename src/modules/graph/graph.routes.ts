import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { GraphController } from './graph.controller.js';
import { GraphRepository } from './graph.repository.js';
import { GraphService } from './graph.service.js';
import { graphQuerySchema, graphResponseSchema, relatedMemoriesResponseSchema, relatedQuerySchema } from './graph.schema.js';
import { MemoryRepository } from '../memories/memory.repository.js';
import { errorResponseSchema, memoryIdParamSchema } from '../memories/memory.schema.js';

const graphRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  const service = new GraphService(new MemoryRepository(app.prisma), new GraphRepository(app.prisma));
  const controller = new GraphController(service);

  const server = app.withTypeProvider<ZodTypeProvider>();

  server.get('/memories/:id/graph', {
    schema: {
      tags: ['memories', 'graph'],
      summary: 'Bounded BFS traversal of a memory\'s relationship graph',
      params: memoryIdParamSchema,
      querystring: graphQuerySchema,
      response: {
        200: graphResponseSchema,
        400: errorResponseSchema,
        404: errorResponseSchema,
      },
    },
    handler: controller.getGraph,
  });

  server.get('/memories/:id/related', {
    schema: {
      tags: ['memories', 'graph'],
      summary: "Directly connected ACTIVE memories via explicit MemoryRelationship edges (not semantic search)",
      params: memoryIdParamSchema,
      querystring: relatedQuerySchema,
      response: {
        200: relatedMemoriesResponseSchema,
        400: errorResponseSchema,
        404: errorResponseSchema,
      },
    },
    handler: controller.getRelated,
  });
};

export default graphRoutes;
