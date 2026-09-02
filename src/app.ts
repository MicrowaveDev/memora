import Fastify from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import {
  hasZodFastifySchemaValidationErrors,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import { Prisma } from '@prisma/client';
import type { Env } from './config/env.js';
import prismaPlugin from './plugins/prisma.js';
import { AppError } from './common/errors/app-error.js';
import healthRoutes from './health/health.routes.js';
import memoryRoutes from './modules/memories/memory.routes.js';

export async function buildApp(env: Env) {
  const app = Fastify({
    logger: { level: env.LOG_LEVEL },
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(swagger, {
    openapi: {
      info: { title: 'Memora API', version: '0.1.0', description: 'Phase 1 persistent memory store' },
    },
    transform: jsonSchemaTransform,
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  await app.register(prismaPlugin);

  app.setErrorHandler((err, req, reply) => {
    if (hasZodFastifySchemaValidationErrors(err)) {
      req.log.warn({ validation: err.validation }, 'validation failed');
      return reply.code(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: err.validation
            .map((issue) => `${issue.instancePath.replace(/^\//, '') || 'body'}: ${issue.message}`)
            .join('; '),
        },
      });
    }

    if (err instanceof AppError) {
      return reply.code(err.statusCode).send({
        error: { code: err.code, message: err.message },
      });
    }

    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      req.log.error({ err }, 'database error');
      return reply.code(500).send({
        error: { code: 'DATABASE_ERROR', message: 'A database error occurred.' },
      });
    }

    req.log.error({ err }, 'unexpected error');
    return reply.code(500).send({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' },
    });
  });

  app.setNotFoundHandler((_req, reply) => {
    reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Route not found.' } });
  });

  await app.register(healthRoutes);
  await app.register(memoryRoutes, { prefix: '/api/v1' });

  return app;
}
