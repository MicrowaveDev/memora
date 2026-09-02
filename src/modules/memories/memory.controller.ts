import type { FastifyReply, FastifyRequest } from 'fastify';
import type {
  CreateMemoryInput,
  ListMemoriesQuery,
  SearchMemoriesInput,
  UpdateMemoryInput,
} from './memory.schema.js';
import { MemoryService } from './memory.service.js';
import type { MemorySearchService } from './memory-search.service.js';

export class MemoryController {
  constructor(
    private readonly service: MemoryService,
    private readonly searchService: MemorySearchService,
  ) {}

  create = async (
    req: FastifyRequest<{ Body: CreateMemoryInput }>,
    reply: FastifyReply,
  ) => {
    const memory = await this.service.createMemory(req.body);
    req.log.info({ operation: 'create', memoryId: memory.id }, 'memory operation');
    return reply.code(201).send(memory);
  };

  get = async (req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const memory = await this.service.getMemory(req.params.id);
    return reply.send(memory);
  };

  list = async (
    req: FastifyRequest<{ Querystring: ListMemoriesQuery }>,
    reply: FastifyReply,
  ) => {
    const result = await this.service.listMemories(req.query);
    return reply.send(result);
  };

  update = async (
    req: FastifyRequest<{ Params: { id: string }; Body: UpdateMemoryInput }>,
    reply: FastifyReply,
  ) => {
    const memory = await this.service.updateMemory(req.params.id, req.body);
    req.log.info({ operation: 'update', memoryId: memory.id }, 'memory operation');
    return reply.send(memory);
  };

  remove = async (req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    await this.service.deleteMemory(req.params.id);
    req.log.info({ operation: 'delete', memoryId: req.params.id }, 'memory operation');
    return reply.code(204).send();
  };

  search = async (
    req: FastifyRequest<{ Body: SearchMemoriesInput }>,
    reply: FastifyReply,
  ) => {
    const result = await this.searchService.search(req.body);
    req.log.info(
      { operation: 'search', resultCount: result.memories.length },
      'memory operation',
    );
    return reply.send(result);
  };
}
