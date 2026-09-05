import type { FastifyReply, FastifyRequest } from 'fastify';
import type {
  CreateMemoryInput,
  ListMemoriesQuery,
  SearchMemoriesInput,
  UpdateMemoryInput,
} from './memory.schema.js';
import { MemoryService } from './memory.service.js';
import type { MemorySearchService } from './memory-search.service.js';
import type { LifecycleService } from './lifecycle/lifecycle.service.js';
import type { ConflictService } from '../conflicts/conflict.service.js';
import type { ConsolidationService } from '../consolidation/consolidation.service.js';
import type { z } from 'zod';
import type { consolidateMemoriesSchema } from '../consolidation/consolidation.schema.js';

type ConsolidateMemoriesInput = z.infer<typeof consolidateMemoriesSchema>;

export class MemoryController {
  constructor(
    private readonly service: MemoryService,
    private readonly searchService: MemorySearchService,
    private readonly lifecycleService: LifecycleService,
    private readonly conflictService: ConflictService,
    private readonly consolidationService: ConsolidationService,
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

  archive = async (req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const memory = await this.lifecycleService.archiveMemory(req.params.id);
    req.log.info({ operation: 'archive', memoryId: memory.id }, 'memory operation');
    return reply.send(memory);
  };

  restore = async (req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const memory = await this.lifecycleService.restoreMemory(req.params.id);
    req.log.info({ operation: 'restore', memoryId: memory.id }, 'memory operation');
    return reply.send(memory);
  };

  lifecycleStats = async (_req: FastifyRequest, reply: FastifyReply) => {
    const stats = await this.lifecycleService.getStats();
    return reply.send(stats);
  };

  relationships = async (req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const relationships = await this.conflictService.getRelationshipsForMemory(req.params.id);
    return reply.send({ relationships });
  };

  resolveConflicts = async (
    req: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply,
  ) => {
    const outcome = await this.conflictService.resolveConflictsForMemory(req.params.id);
    req.log.info(
      { operation: 'resolve-conflicts', memoryId: req.params.id, ...outcome },
      'memory operation',
    );
    return reply.send(outcome);
  };

  consolidate = async (
    req: FastifyRequest<{ Body: ConsolidateMemoriesInput }>,
    reply: FastifyReply,
  ) => {
    const result = await this.consolidationService.consolidate(req.body.memoryIds);
    req.log.info(
      { operation: 'consolidate', memoryId: result.memory.id, sourceCount: result.consolidatedFrom.length },
      'memory operation',
    );
    return reply.code(201).send(result);
  };
}
