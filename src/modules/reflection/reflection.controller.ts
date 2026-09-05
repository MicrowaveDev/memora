import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ReflectionService } from './reflection.service.js';
import type { ReflectRequestInput } from './reflection.schema.js';

export class ReflectionController {
  constructor(private readonly service: ReflectionService) {}

  reflect = async (req: FastifyRequest<{ Body: ReflectRequestInput }>, reply: FastifyReply) => {
    const result = await this.service.reflect(req.body);
    req.log.info(
      { operation: 'reflect', created: result.memory !== null, evidenceCount: result.evidence.length },
      'memory operation',
    );
    return reply.code(result.memory ? 201 : 200).send(result);
  };
}
