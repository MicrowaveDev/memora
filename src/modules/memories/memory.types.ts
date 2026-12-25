import type {
  Memory as PrismaMemory,
  MemoryStatus as PrismaMemoryStatus,
  MemoryType as PrismaMemoryType,
} from '../../prisma-client.js';
import type { MEMORY_STATUSES, MEMORY_TYPES } from './memory.schema.js';

export type MemoryType = (typeof MEMORY_TYPES)[number];
export type MemoryStatus = (typeof MEMORY_STATUSES)[number];

export type Memory = PrismaMemory;

export const toDbMemoryType = (type: MemoryType): PrismaMemoryType =>
  type.toUpperCase() as PrismaMemoryType;

export const fromDbMemoryType = (type: PrismaMemoryType): MemoryType =>
  type.toLowerCase() as MemoryType;

export const toDbMemoryStatus = (status: MemoryStatus): PrismaMemoryStatus =>
  status.toUpperCase() as PrismaMemoryStatus;

export const fromDbMemoryStatus = (status: PrismaMemoryStatus): MemoryStatus =>
  status.toLowerCase() as MemoryStatus;

/** Shape of a memory row as returned by hand-written raw SQL (the `embedding`
 * column is a Prisma `Unsupported` type, so it's never selected through it). */
export interface MemoryRow {
  id: string;
  memoryType: PrismaMemoryType;
  content: string;
  importance: number;
  confidence: number;
  metadata: unknown;
  accessCount: number;
  lastAccessedAt: Date | null;
  strength: number;
  status: PrismaMemoryStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface MemorySearchRow extends MemoryRow {
  preferred?: boolean;
  similarity: number;
}

export interface KeywordCandidateRow extends MemoryRow {
  preferred?: boolean;
  keywordScore: number;
}
