import { PrismaPg } from '@prisma/adapter-pg';
import fp from 'fastify-plugin';
import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { PrismaClient } from '../prisma-client.js';

declare module 'fastify' {
  interface FastifyInstance {
    prisma: PrismaClient;
  }
}

export interface PrismaPluginOptions {
  databaseUrl: string;
}

const prismaPlugin: FastifyPluginAsync<PrismaPluginOptions> = async (
  app: FastifyInstance,
  opts,
) => {
  const adapter = new PrismaPg({ connectionString: opts.databaseUrl });
  const prisma = new PrismaClient({ adapter });
  await prisma.$connect();

  app.decorate('prisma', prisma);

  app.addHook('onClose', async (instance) => {
    await instance.prisma.$disconnect();
  });
};

export default fp(prismaPlugin);
