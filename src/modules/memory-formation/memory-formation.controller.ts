import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ConversationInput } from './extraction.schema.js';
import type { MemoryFormationService } from './memory-formation.service.js';

export class MemoryFormationController {
  constructor(private readonly service: MemoryFormationService) {}

  extract = async (
    req: FastifyRequest<{ Body: ConversationInput }>,
    reply: FastifyReply,
  ) => {
    const start = Date.now();
    req.log.info({ event: 'memory_extraction_started' }, 'memory extraction started');

    const memories = await this.service.extractCandidates(req.body.conversation);

    req.log.info(
      {
        event: 'memory_extraction_completed',
        candidateCount: memories.length,
        extractionDurationMs: Date.now() - start,
      },
      'memory extraction completed',
    );
    return reply.send({ memories });
  };

  extractAndSave = async (
    req: FastifyRequest<{ Body: ConversationInput }>,
    reply: FastifyReply,
  ) => {
    const start = Date.now();
    req.log.info({ event: 'memory_extraction_started' }, 'memory extraction started');

    const result = await this.service.extractAndSave(req.body.conversation);

    req.log.info(
      {
        event: 'memory_extraction_completed',
        createdCount: result.created.length,
        skippedCount: result.skipped.length,
        extractionDurationMs: Date.now() - start,
      },
      'memory extraction completed',
    );
    return reply.send(result);
  };
}
