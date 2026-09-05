import { Prisma } from '../../prisma-client.js';
import { NotFoundError } from '../../common/errors/app-error.js';
import type { CreateMemoryInput, ListMemoriesQuery, UpdateMemoryInput } from './memory.schema.js';
import { MemoryRepository } from './memory.repository.js';
import {
  fromDbMemoryOrigin,
  fromDbMemoryStatus,
  fromDbMemoryType,
  type MemoryRow,
} from './memory.types.js';

export interface MemoryDto {
  id: string;
  memoryType: string;
  content: string;
  importance: number;
  confidence: number;
  metadata: unknown;
  accessCount: number;
  lastAccessedAt: string | null;
  strength: number;
  status: string;
  origin: string;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryListDto {
  items: MemoryDto[];
  total: number;
  limit: number;
  offset: number;
}

/** Exported so LifecycleService (archive/restore) can return the same DTO
 * shape without a second, divergent Row→DTO mapping. */
export const toMemoryDto = (memory: MemoryRow): MemoryDto => ({
  id: memory.id,
  memoryType: fromDbMemoryType(memory.memoryType),
  content: memory.content,
  importance: memory.importance,
  confidence: memory.confidence,
  metadata: memory.metadata,
  accessCount: memory.accessCount,
  lastAccessedAt: memory.lastAccessedAt?.toISOString() ?? null,
  strength: memory.strength,
  status: fromDbMemoryStatus(memory.status),
  origin: fromDbMemoryOrigin(memory.origin),
  createdAt: memory.createdAt.toISOString(),
  updatedAt: memory.updatedAt.toISOString(),
});

export function isPrismaNotFound(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025';
}

export class MemoryService {
  constructor(private readonly repo: MemoryRepository) {}

  async createMemory(input: CreateMemoryInput): Promise<MemoryDto> {
    const memory = await this.repo.create(input);
    return toMemoryDto(memory);
  }

  /** Used by the memory formation pipeline for accepted, non-duplicate candidates.
   * The caller is responsible for generating and validating `embedding` first —
   * this method only persists it, keeping this service embedding-provider-agnostic. */
  async createMemoryWithEmbedding(
    input: CreateMemoryInput,
    embedding: number[],
  ): Promise<MemoryDto> {
    const memory = await this.repo.createWithEmbedding(input, embedding);
    return toMemoryDto(memory);
  }

  async getMemory(id: string): Promise<MemoryDto> {
    const memory = await this.repo.findById(id);
    if (!memory) {
      throw new NotFoundError('MEMORY_NOT_FOUND', 'Memory not found.');
    }
    return toMemoryDto(memory);
  }

  async listMemories(query: ListMemoriesQuery): Promise<MemoryListDto> {
    const { items, total } = await this.repo.findMany(query);
    return {
      items: items.map(toMemoryDto),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }

  async updateMemory(id: string, input: UpdateMemoryInput): Promise<MemoryDto> {
    try {
      const memory = await this.repo.update(id, input);
      return toMemoryDto(memory);
    } catch (err) {
      if (isPrismaNotFound(err)) {
        throw new NotFoundError('MEMORY_NOT_FOUND', 'Memory not found.');
      }
      throw err;
    }
  }

  async deleteMemory(id: string): Promise<void> {
    try {
      await this.repo.delete(id);
    } catch (err) {
      if (isPrismaNotFound(err)) {
        throw new NotFoundError('MEMORY_NOT_FOUND', 'Memory not found.');
      }
      throw err;
    }
  }
}
