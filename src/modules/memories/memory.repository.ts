import type { Prisma, PrismaClient } from '../../prisma-client.js';
import { toDbMemoryType } from './memory.types.js';
import type { MemoryType } from './memory.types.js';

export interface CreateMemoryData {
  memoryType: MemoryType;
  content: string;
  importance: number;
  confidence: number;
  metadata?: Record<string, unknown> | null;
}

export interface UpdateMemoryData {
  memoryType?: MemoryType;
  content?: string;
  importance?: number;
  confidence?: number;
  metadata?: Record<string, unknown> | null;
}

export interface ListMemoriesFilter {
  memoryType?: MemoryType;
  limit: number;
  offset: number;
}

export class MemoryRepository {
  constructor(private readonly prisma: PrismaClient) {}

  create(data: CreateMemoryData) {
    return this.prisma.memory.create({
      data: {
        memoryType: toDbMemoryType(data.memoryType),
        content: data.content,
        importance: data.importance,
        confidence: data.confidence,
        metadata: data.metadata as Prisma.InputJsonValue | undefined,
      },
    });
  }

  findById(id: string) {
    return this.prisma.memory.findUnique({ where: { id } });
  }

  async findMany(filter: ListMemoriesFilter) {
    const where = filter.memoryType ? { memoryType: toDbMemoryType(filter.memoryType) } : {};

    const [items, total] = await Promise.all([
      this.prisma.memory.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: filter.limit,
        skip: filter.offset,
      }),
      this.prisma.memory.count({ where }),
    ]);

    return { items, total };
  }

  update(id: string, data: UpdateMemoryData) {
    return this.prisma.memory.update({
      where: { id },
      data: {
        ...(data.memoryType !== undefined && { memoryType: toDbMemoryType(data.memoryType) }),
        ...(data.content !== undefined && { content: data.content }),
        ...(data.importance !== undefined && { importance: data.importance }),
        ...(data.confidence !== undefined && { confidence: data.confidence }),
        ...(data.metadata !== undefined && {
          metadata: data.metadata as Prisma.InputJsonValue,
        }),
      },
    });
  }

  delete(id: string) {
    return this.prisma.memory.delete({ where: { id } });
  }
}
