import { Prisma, type PrismaClient } from '../../prisma-client.js';
import type { LibraryQuery, MaterialDocument } from './materials.schema.js';

interface LibraryItem {
  documentKey: string;
  documentTitle: string;
  type: MaterialDocument['type'];
  blockKey: string;
  title: string;
  body: string;
  senior?: string;
  example?: string;
  keywords: string[];
}
interface CommittedItem extends LibraryItem {
  revision: number;
  updatedAt: string;
}
interface LibraryResult {
  items: CommittedItem[];
  keywords: { keyword: string; count: number }[];
  untaggedCount: number;
  total: number;
}

export class LibraryRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async read(filters: LibraryQuery) {
    const pageSize = 50;
    const offset = (filters.page - 1) * pageSize;
    const type = filters.type === 'all' ? Prisma.empty : Prisma.sql`WHERE d.type = ${filters.type}`;
    const keywords = filters.keyword ? [filters.keyword] : (filters.keywords ?? []);
    const selection =
      keywords.length || filters.untagged
        ? Prisma.sql`WHERE jsonb_exists_any(keywords, ${keywords}::text[])
          OR (${Boolean(filters.untagged)} AND jsonb_array_length(keywords) = 0)`
        : Prisma.empty;
    const [result] = await this.prisma.$queryRaw<LibraryResult[]>`
      WITH blocks AS (
        SELECT d.key AS "documentKey", d.title AS "documentTitle", d.type,
          entry.value->>'key' AS "blockKey", entry.value->>'title' AS title,
          entry.value->>'senior' AS senior, entry.value->>'example' AS example,
          entry.value->>'body' AS body, entry.value->'keywords' AS keywords,
          d.revision, d.updated_at AS "updatedAt", entry.ordinality
        FROM "material_documents" d
        CROSS JOIN LATERAL jsonb_array_elements(d.payload->'blocks') WITH ORDINALITY AS entry
        ${type}
      ), matching AS (
        SELECT * FROM blocks ${selection}
      ), topics AS (
        SELECT tag AS keyword, count(*)::int AS count
        FROM blocks CROSS JOIN LATERAL jsonb_array_elements_text(keywords) AS tag
        GROUP BY tag
      )
      SELECT
        COALESCE((
          SELECT jsonb_agg(jsonb_strip_nulls(to_jsonb(item) - 'ordinality') ORDER BY item."documentKey" COLLATE "C", item.ordinality)
          FROM (
            SELECT * FROM matching ORDER BY "documentKey" COLLATE "C", ordinality
            LIMIT ${pageSize} OFFSET ${offset}
          ) item
        ), '[]'::jsonb) AS items,
        COALESCE((SELECT jsonb_agg(topics ORDER BY keyword COLLATE "C") FROM topics), '[]'::jsonb) AS keywords,
        (SELECT count(*)::int FROM blocks WHERE jsonb_array_length(keywords) = 0) AS "untaggedCount",
        (SELECT count(*)::int FROM matching) AS total
    `;
    return { ...result!, page: filters.page, pageSize };
  }
}

export type LibraryPage = Awaited<ReturnType<LibraryRepository['read']>>;
