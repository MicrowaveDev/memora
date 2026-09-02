import { Prisma } from '../../prisma-client.js';
import type { PrismaClient } from '../../prisma-client.js';
import { toDbMemoryType } from './memory.types.js';
import type { KeywordCandidateRow, MemoryRow, MemorySearchRow, MemoryType } from './memory.types.js';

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

export interface SimilarMemoriesOptions {
  limit: number;
  minSimilarity?: number;
  memoryType?: MemoryType;
}

/** pgvector expects a text literal like "[0.1,0.2,0.3]", cast via `::vector`. */
function toVectorLiteral(embedding: number[]): string {
  return JSON.stringify(embedding);
}

const MEMORY_ROW_COLUMNS = Prisma.sql`id, memory_type AS "memoryType", content, importance,
  confidence, metadata, created_at AS "createdAt", updated_at AS "updatedAt"`;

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

  /** Creates a memory and its embedding atomically. Raw SQL is required because
   * `embedding` is a Prisma `Unsupported` type and has no ORM-level write path. */
  async createWithEmbedding(data: CreateMemoryData, embedding: number[]): Promise<MemoryRow> {
    const rows = await this.prisma.$queryRaw<MemoryRow[]>`
      INSERT INTO "memories" (id, memory_type, content, importance, confidence, metadata, embedding, created_at, updated_at)
      VALUES (
        gen_random_uuid(),
        ${toDbMemoryType(data.memoryType)}::"MemoryType",
        ${data.content},
        ${data.importance},
        ${data.confidence},
        ${JSON.stringify(data.metadata ?? null)}::jsonb,
        ${toVectorLiteral(embedding)}::vector,
        NOW(),
        NOW()
      )
      RETURNING ${MEMORY_ROW_COLUMNS}
    `;
    return rows[0] as MemoryRow;
  }

  /** Sets embedding on an existing row without touching `updatedAt` — a backfill
   * is an infrastructure operation, not a content change. */
  async updateEmbedding(memoryId: string, embedding: number[]): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE "memories" SET embedding = ${toVectorLiteral(embedding)}::vector WHERE id = ${memoryId}::uuid
    `;
  }

  async findWithoutEmbedding(limit?: number): Promise<Array<{ id: string; content: string }>> {
    const limitClause = limit !== undefined ? Prisma.sql`LIMIT ${limit}` : Prisma.empty;
    return this.prisma.$queryRaw<Array<{ id: string; content: string }>>`
      SELECT id, content FROM "memories" WHERE embedding IS NULL ORDER BY created_at ASC ${limitClause}
    `;
  }

  async findSimilarMemories(
    embedding: number[],
    options: SimilarMemoriesOptions,
  ): Promise<MemorySearchRow[]> {
    const vectorLiteral = toVectorLiteral(embedding);
    const memoryTypeFilter = options.memoryType
      ? Prisma.sql`AND memory_type = ${toDbMemoryType(options.memoryType)}::"MemoryType"`
      : Prisma.empty;
    const similarityFilter =
      options.minSimilarity !== undefined
        ? Prisma.sql`AND 1 - (embedding <=> ${vectorLiteral}::vector) >= ${options.minSimilarity}`
        : Prisma.empty;

    return this.prisma.$queryRaw<MemorySearchRow[]>`
      SELECT ${MEMORY_ROW_COLUMNS}, 1 - (embedding <=> ${vectorLiteral}::vector) AS similarity
      FROM "memories"
      WHERE embedding IS NOT NULL
      ${memoryTypeFilter}
      ${similarityFilter}
      ORDER BY embedding <=> ${vectorLiteral}::vector
      LIMIT ${options.limit}
    `;
  }

  /** PostgreSQL full-text search over `content` only (no metadata/JSON search —
   * kept simple per spec). Backed by a GIN index on the same expression. */
  async findKeywordCandidates(
    query: string,
    options: { limit: number; memoryType?: MemoryType },
  ): Promise<KeywordCandidateRow[]> {
    const memoryTypeFilter = options.memoryType
      ? Prisma.sql`AND memory_type = ${toDbMemoryType(options.memoryType)}::"MemoryType"`
      : Prisma.empty;

    return this.prisma.$queryRaw<KeywordCandidateRow[]>`
      SELECT ${MEMORY_ROW_COLUMNS},
        ts_rank(to_tsvector('english', content), plainto_tsquery('english', ${query})) AS "keywordScore"
      FROM "memories"
      WHERE to_tsvector('english', content) @@ plainto_tsquery('english', ${query})
      ${memoryTypeFilter}
      ORDER BY "keywordScore" DESC
      LIMIT ${options.limit}
    `;
  }
}
