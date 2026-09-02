import type { Memory as PrismaMemory, MemoryType as PrismaMemoryType } from '../../prisma-client.js';
import type { MEMORY_TYPES } from './memory.schema.js';

export type MemoryType = (typeof MEMORY_TYPES)[number];

export type Memory = PrismaMemory;

export const toDbMemoryType = (type: MemoryType): PrismaMemoryType =>
  type.toUpperCase() as PrismaMemoryType;

export const fromDbMemoryType = (type: PrismaMemoryType): MemoryType =>
  type.toLowerCase() as MemoryType;
