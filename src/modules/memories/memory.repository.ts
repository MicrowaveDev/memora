import { Prisma } from '../../prisma-client.js';
import type { PrismaClient } from '../../prisma-client.js';
import { toDbMemoryStatus, toDbMemoryType } from './memory.types.js';
import type {
  KeywordCandidateRow,
  MemoryRow,
  MemorySearchRow,
  MemoryStatus,
  MemoryType,
} from './memory.types.js';
import type { LifecycleCandidate, LifecycleStats } from './lifecycle/lifecycle.types.js';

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
  status: MemoryStatus;
  limit: number;
  offset: number;
}

export interface CandidateScope {
  corpus: string;
  indexFingerprint: string;
  materialType?: string;
  answeredOnly?: boolean;
  preferredTags?: string[];
}

// Use the eligibility snapshot, without copying tags to the index.
function preference(scope?: CandidateScope) {
  if (!scope?.preferredTags?.length) return Prisma.empty;
  return Prisma.sql`, EXISTS (
    SELECT 1 FROM material_documents d
    CROSS JOIN LATERAL jsonb_array_elements(d.payload->'blocks') AS b(block)
    WHERE d.id::text = memories.metadata->>'documentId'
      AND d.key = memories.metadata->>'documentKey'
      AND d.index_fingerprint = ${scope.indexFingerprint}
      AND block->>'key' = memories.metadata->>'blockKey'
      AND jsonb_exists_any(block->'keywords', ${scope.preferredTags}::text[])
  ) AS preferred`;
}

// Match String.trim() even for legacy source rows containing only whitespace.
const trimChars = ' \t\n\r\v\f\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';

function candidateScopeFilter(scope?: CandidateScope) {
  if (!scope) return Prisma.empty;
  const type = scope.materialType
    ? Prisma.sql`AND metadata->>'type' = ${scope.materialType}`
    : Prisma.empty;
  // Read canonical source in the candidate snapshot so keyword-only edits take
  // effect even when the embedding is reused. No new index fields are required.
  const answered = scope.answeredOnly
    ? Prisma.sql`AND EXISTS (
        SELECT 1 FROM material_documents d
        CROSS JOIN LATERAL jsonb_array_elements(d.payload->'blocks') AS b(block)
        WHERE d.key = memories.metadata->>'documentKey'
          AND d.id::text = memories.metadata->>'documentId'
          AND d.index_fingerprint = ${scope.indexFingerprint}
          AND d.type = 'questions_answers'
          AND block->>'key' = memories.metadata->>'blockKey'
          AND btrim(block->>'body', ${trimChars}) <> ''
          AND btrim(block->>'body', ${trimChars}) <> btrim(block->>'title', ${trimChars})
          AND lower(btrim(block->>'body', ${trimChars})) <> 'question-only'
          AND NOT (block->'keywords' @> '["question-only"]'::jsonb)
      )`
    : Prisma.empty;
  return Prisma.sql`AND metadata->>'corpus' = ${scope.corpus}
    AND metadata->>'indexFingerprint' = ${scope.indexFingerprint}
    ${type}
    ${answered}`;
}

export interface SimilarMemoriesOptions {
  limit: number;
  minSimilarity?: number;
  memoryType?: MemoryType;
}

export interface ReinforcementUpdate {
  id: string;
  newStrength: number;
}

/** pgvector expects a text literal like "[0.1,0.2,0.3]", cast via `::vector`. */
function toVectorLiteral(embedding: number[]): string {
  return JSON.stringify(embedding);
}

const MEMORY_ROW_COLUMNS = Prisma.sql`id, memory_type AS "memoryType", content, importance,
  confidence, metadata, access_count AS "accessCount", last_accessed_at AS "lastAccessedAt",
  strength, status, created_at AS "createdAt", updated_at AS "updatedAt"`;

/** Also accepts a Prisma transaction client, so other modules (e.g.
 * consolidation) can do `new MemoryRepository(tx)` inside their own
 * `$transaction(...)` and reuse `createWithEmbedding` instead of duplicating
 * its raw-SQL insert. */
type MemoryPrismaClient = PrismaClient | Prisma.TransactionClient;

export class MemoryRepository {
  constructor(private readonly prisma: MemoryPrismaClient) {}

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

  findByIds(ids: string[]) {
    return this.prisma.memory.findMany({ where: { id: { in: ids } } });
  }

  async findMany(filter: ListMemoriesFilter) {
    const where = {
      status: toDbMemoryStatus(filter.status),
      ...(filter.memoryType && { memoryType: toDbMemoryType(filter.memoryType) }),
    };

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

  /** Manual, unconditional status flips — bypass lifecycle policy entirely,
   * since these represent an explicit human/API decision, not automatic
   * maintenance (see lifecycle.service.ts for the policy-driven path). */
  archive(id: string) {
    return this.prisma.memory.update({ where: { id }, data: { status: 'ARCHIVED' } });
  }

  restore(id: string) {
    return this.prisma.memory.update({ where: { id }, data: { status: 'ACTIVE' } });
  }

  /** Creates a memory and its embedding atomically. Raw SQL is required because
   * `embedding` is a Prisma `Unsupported` type and has no ORM-level write path.
   * Lifecycle columns (accessCount, strength, status) are left to their DB
   * defaults — every new memory starts identically regardless of creation path. */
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

  /** Archived memories are always excluded from semantic/keyword retrieval —
   * unlike the plain list endpoint, there's no override to include them here. */
  async findSimilarMemories(
    embedding: number[],
    options: SimilarMemoriesOptions & { scope?: CandidateScope },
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
      SELECT ${MEMORY_ROW_COLUMNS}, 1 - (embedding <=> ${vectorLiteral}::vector) AS similarity ${preference(options.scope)}
      FROM "memories"
      WHERE embedding IS NOT NULL
      AND status = 'ACTIVE'
      ${memoryTypeFilter}
      ${similarityFilter}
      ${candidateScopeFilter(options.scope)}
      ORDER BY embedding <=> ${vectorLiteral}::vector
      LIMIT ${options.limit}
    `;
  }

  async findScopedCandidates(query: string, embedding: number[], options: SimilarMemoriesOptions,
    scope: CandidateScope): Promise<[MemorySearchRow[], KeywordCandidateRow[]]> {
    // Both candidate lists must see the same committed revision of each document.
    if (!('$transaction' in this.prisma)) throw new Error('Scoped search requires a Prisma client.');
    return this.prisma.$transaction(async (tx) => {
      const repo = new MemoryRepository(tx);
      const semantic = await repo.findSimilarMemories(embedding, { ...options, scope });
      const lexical = await repo.findKeywordCandidates(query, { ...options, scope });
      return [semantic, lexical];
    }, { isolationLevel: 'RepeatableRead' });
  }

  /** Near-duplicates of an existing ACTIVE memory, by embedding similarity.
   * Used by the consolidation cron, which has no embedding in hand — the seed's
   * vector is read via a subquery so it never leaves Postgres. Excludes the seed
   * itself and archived memories. Returns [] if the seed has no embedding. */
  async findSimilarToMemory(
    memoryId: string,
    options: SimilarMemoriesOptions,
  ): Promise<MemorySearchRow[]> {
    const seedEmbedding = Prisma.sql`(SELECT embedding FROM "memories" WHERE id = ${memoryId}::uuid)`;
    const memoryTypeFilter = options.memoryType
      ? Prisma.sql`AND memory_type = ${toDbMemoryType(options.memoryType)}::"MemoryType"`
      : Prisma.empty;
    const similarityFilter =
      options.minSimilarity !== undefined
        ? Prisma.sql`AND 1 - (embedding <=> ${seedEmbedding}) >= ${options.minSimilarity}`
        : Prisma.empty;

    return this.prisma.$queryRaw<MemorySearchRow[]>`
      SELECT ${MEMORY_ROW_COLUMNS}, 1 - (embedding <=> ${seedEmbedding}) AS similarity
      FROM "memories"
      WHERE embedding IS NOT NULL
      AND status = 'ACTIVE'
      AND id != ${memoryId}::uuid
      ${memoryTypeFilter}
      ${similarityFilter}
      ORDER BY embedding <=> ${seedEmbedding}
      LIMIT ${options.limit}
    `;
  }

  /** PostgreSQL full-text search over `content` only (no metadata/JSON search —
   * kept simple per spec). Backed by a GIN index on the same expression.
   * Archived memories are always excluded (see findSimilarMemories). */
  async findKeywordCandidates(
    query: string,
    options: { limit: number; memoryType?: MemoryType; scope?: CandidateScope },
  ): Promise<KeywordCandidateRow[]> {
    const memoryTypeFilter = options.memoryType
      ? Prisma.sql`AND memory_type = ${toDbMemoryType(options.memoryType)}::"MemoryType"`
      : Prisma.empty;

    return this.prisma.$queryRaw<KeywordCandidateRow[]>`
      SELECT ${MEMORY_ROW_COLUMNS},
        ts_rank(to_tsvector('english', content), plainto_tsquery('english', ${query})) AS "keywordScore" ${preference(options.scope)}
      FROM "memories"
      WHERE to_tsvector('english', content) @@ plainto_tsquery('english', ${query})
      AND status = 'ACTIVE'
      ${memoryTypeFilter}
      ${candidateScopeFilter(options.scope)}
      ORDER BY "keywordScore" DESC
      LIMIT ${options.limit}
    `;
  }

  /** Records exactly one access per memory and applies its (already-computed,
   * per-memory) reinforced strength — a single batched UPDATE regardless of how
   * many memories were returned. The caller computes `newStrength` via the pure
   * `reinforceMemory` policy function first, so this is the one place that
   * formula's result gets persisted (no second, conflicting implementation of
   * the reinforcement math lives in SQL). */
  async recordAccessAndReinforce(updates: ReinforcementUpdate[], now: Date): Promise<void> {
    if (updates.length === 0) {
      return;
    }
    const valuesSql = Prisma.join(
      updates.map((u) => Prisma.sql`(${u.id}::uuid, ${u.newStrength}::float8)`),
      ', ',
    );
    await this.prisma.$executeRaw`
      UPDATE "memories" AS m
      SET access_count = m.access_count + 1,
          last_accessed_at = ${now},
          strength = v.new_strength
      FROM (VALUES ${valuesSql}) AS v(id, new_strength)
      WHERE m.id = v.id
    `;
  }

  /** Full snapshot of every ACTIVE memory's lifecycle-relevant fields, for the
   * maintenance command to evaluate. One query, not paginated reads, so
   * archiving rows mid-run can't shift an OFFSET-based page (see backfill
   * script for the same reasoning at Phase 3). Batching for archive writes
   * happens in lifecycle.service.ts, in memory over this array. */
  async findActiveForLifecycle(): Promise<LifecycleCandidate[]> {
    return this.prisma.memory.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, importance: true, strength: true, lastAccessedAt: true, createdAt: true },
    });
  }

  async archiveMany(ids: string[]): Promise<number> {
    if (ids.length === 0) {
      return 0;
    }
    const result = await this.prisma.memory.updateMany({
      where: { id: { in: ids } },
      data: { status: 'ARCHIVED' },
    });
    return result.count;
  }

  async getLifecycleStats(): Promise<LifecycleStats> {
    const [active, archived, neverAccessed, avg] = await Promise.all([
      this.prisma.memory.count({ where: { status: 'ACTIVE' } }),
      this.prisma.memory.count({ where: { status: 'ARCHIVED' } }),
      this.prisma.memory.count({ where: { lastAccessedAt: null } }),
      this.prisma.memory.aggregate({ _avg: { accessCount: true } }),
    ]);
    return {
      active,
      archived,
      neverAccessed,
      averageAccessCount: avg._avg.accessCount ?? 0,
    };
  }
}
