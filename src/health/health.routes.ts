import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';

export default async function healthRoutes(app: FastifyInstance) {
  const server = app.withTypeProvider<ZodTypeProvider>();

  server.get('/health', {
    schema: {
      tags: ['health'],
      summary: 'Liveness check',
      response: { 200: z.object({ status: z.literal('ok') }) },
    },
    handler: async () => ({ status: 'ok' as const }),
  });

  server.get('/health/db', {
    schema: {
      tags: ['health'],
      summary: 'Database connectivity check',
      response: {
        200: z.object({ status: z.literal('ok'), database: z.literal('connected') }),
        503: z.object({ status: z.literal('error'), database: z.literal('disconnected') }),
      },
    },
    handler: async (_req, reply) => {
      try {
        await app.prisma.$queryRaw`SELECT 1`;
        return { status: 'ok' as const, database: 'connected' as const };
      } catch (err) {
        app.log.error({ err }, 'database health check failed');
        return reply.code(503).send({ status: 'error' as const, database: 'disconnected' as const });
      }
    },
  });
}
