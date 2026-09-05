import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AgentService } from './agent.service.js';
import type { AgentChatInput } from './agent.schema.js';

export class AgentController {
  constructor(private readonly service: AgentService) {}

  chat = async (req: FastifyRequest<{ Body: AgentChatInput }>, reply: FastifyReply) => {
    const result = await this.service.chat(req.body.message, req.body.debug);
    req.log.info(
      { operation: 'agent-chat', memoriesUsed: result.memoriesUsed.length },
      'agent operation',
    );
    return reply.send(result);
  };
}
