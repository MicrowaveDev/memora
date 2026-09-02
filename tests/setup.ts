import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';

export const prisma = new PrismaClient();

export async function buildTestApp(): Promise<FastifyInstance> {
  const env = loadEnv();
  return buildApp(env);
}

export async function resetDb(): Promise<void> {
  await prisma.memory.deleteMany();
}
