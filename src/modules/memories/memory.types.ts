import type {
  Memory as PrismaMemory,
  MemoryOrigin as PrismaMemoryOrigin,
  MemoryStatus as PrismaMemoryStatus,
  MemoryType as PrismaMemoryType,
} from '../../prisma-client.js';
import type { MEMORY_ORIGINS, MEMORY_STATUSES, MEMORY_TYPES } from './memory.schema.js';

export type MemoryType = (typeof MEMORY_TYPES)[number];
export type MemoryStatus = (typeof MEMORY_STATUSES)[number];
export type MemoryOrigin = (typeof MEMORY_ORIGINS)[number];

export type Memory = PrismaMemory;

export const toDbMemoryType = (type: MemoryType): PrismaMemoryType =>
  type.toUpperCase() as PrismaMemoryType;

export const fromDbMemoryType = (type: PrismaMemoryType): MemoryType =>
  type.toLowerCase() as MemoryType;

export const toDbMemoryStatus = (status: MemoryStatus): PrismaMemoryStatus =>
  status.toUpperCase() as PrismaMemoryStatus;

export const fromDbMemoryStatus = (status: PrismaMemoryStatus): MemoryStatus =>
  status.toLowerCase() as MemoryStatus;

export const toDbMemoryOrigin = (origin: MemoryOrigin): PrismaMemoryOrigin =>
  origin.toUpperCase() as PrismaMemoryOrigin;

export const fromDbMemoryOrigin = (origin: PrismaMemoryOrigin): MemoryOrigin =>
  origin.toLowerCase() as MemoryOrigin;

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
  origin: PrismaMemoryOrigin;
  createdAt: Date;
  updatedAt: Date;
}

export interface MemorySearchRow extends MemoryRow {
  similarity: number;
}

export interface KeywordCandidateRow extends MemoryRow {
  keywordScore: number;
}
