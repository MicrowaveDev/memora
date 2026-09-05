import type { FastifyReply, FastifyRequest } from 'fastify';
import type { GraphService } from './graph.service.js';
import type { GraphQuery, RelatedQuery } from './graph.schema.js';

export class GraphController {
  constructor(private readonly service: GraphService) {}

  getGraph = async (
    req: FastifyRequest<{ Params: { id: string }; Querystring: GraphQuery }>,
    reply: FastifyReply,
  ) => {
    const result = await this.service.getGraph(req.params.id, req.query.depth, req.query.maxNodes);
    return reply.send(result);
  };

  getRelated = async (
    req: FastifyRequest<{ Params: { id: string }; Querystring: RelatedQuery }>,
    reply: FastifyReply,
  ) => {
    const result = await this.service.getRelatedMemories(req.params.id, req.query.limit);
    return reply.send(result);
  };
}
