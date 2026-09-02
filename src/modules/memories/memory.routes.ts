import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { MemoryController } from './memory.controller.js';
import { MemoryRepository } from './memory.repository.js';
import { MemoryService } from './memory.service.js';
import {
  createMemorySchema,
  errorResponseSchema,
  listMemoriesQuerySchema,
  memoryIdParamSchema,
  memoryListResponseSchema,
  memoryResponseSchema,
  updateMemorySchema,
} from './memory.schema.js';

export default async function memoryRoutes(app: FastifyInstance) {
  const repo = new MemoryRepository(app.prisma);
  const service = new MemoryService(repo);
  const controller = new MemoryController(service);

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
      summary: 'List memories',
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
}
