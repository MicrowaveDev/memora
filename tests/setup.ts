import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import type { FastifyInstance } from 'fastify';
import { buildApp, type BuildAppDeps } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { PrismaClient } from '../src/prisma-client.js';

const env = loadEnv();

export const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL }) });

export async function buildTestApp(deps: BuildAppDeps = {}): Promise<FastifyInstance> {
  return buildApp(env, deps);
}

export async function resetDb(): Promise<void> {
  await prisma.memory.deleteMany();
  await prisma.chatSession.deleteMany();
}
