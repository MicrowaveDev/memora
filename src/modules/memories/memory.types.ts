import type { Memory as PrismaMemory, MemoryType as PrismaMemoryType } from '../../prisma-client.js';
import type { MEMORY_TYPES } from './memory.schema.js';

export type MemoryType = (typeof MEMORY_TYPES)[number];

export type Memory = PrismaMemory;

export const toDbMemoryType = (type: MemoryType): PrismaMemoryType =>
  type.toUpperCase() as PrismaMemoryType;

export const fromDbMemoryType = (type: PrismaMemoryType): MemoryType =>
  type.toLowerCase() as MemoryType;

/** Shape of a memory row as returned by hand-written raw SQL (the `embedding`
 * column is a Prisma `Unsupported` type, so it's never selected through it). */
export interface MemoryRow {
  id: string;
  memoryType: PrismaMemoryType;
  content: string;
  importance: number;
  confidence: number;
  metadata: unknown;
  createdAt: Date;
  updatedAt: Date;
}

export interface MemorySearchRow extends MemoryRow {
  similarity: number;
}

export interface KeywordCandidateRow extends MemoryRow {
  keywordScore: number;
}
