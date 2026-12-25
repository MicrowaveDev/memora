import { Prisma, type PrismaClient } from '../../prisma-client.js';
import { MemoryRepository } from '../memories/memory.repository.js';
import type { MaterialDocument } from './materials.schema.js';

export const materialsCorpus = 'materials-v1';

export interface IndexBlock {
  blockKey: string;
  blockTitle: string;
  content: string;
  inputHash: string;
  embedding?: number[];
}

export class MaterialsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  list() {
    return this.prisma.materialDocument.findMany({
      orderBy: { key: 'asc' },
      select: { key: true, title: true, type: true, revision: true, updatedAt: true },
    });
  }

  find(key: string) {
    return this.prisma.materialDocument.findUnique({ where: { key } });
  }

  async hasOtherFingerprint(fingerprint: string, db: Prisma.TransactionClient = this.prisma) {
    return Boolean(
      await db.materialDocument.findFirst({
        where: { indexFingerprint: { not: fingerprint } },
        select: { id: true },
      }),
    );
  }

  async save(
    input: {
      document: MaterialDocument;
      expectedRevision: number;
      id?: string;
      payloadHash: string;
      fingerprint: string;
      model: string;
      blocks: IndexBlock[];
      removed: string[];
    },
    signal: AbortSignal,
  ) {
    const { document, expectedRevision, payloadHash, fingerprint, model, blocks, removed } = input;
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Serialize only the short write phase, including first imports by different app instances.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(53170485)`;
        signal.throwIfAborted();
        if (await this.hasOtherFingerprint(fingerprint, tx)) return 'fingerprint';

        const data = {
          title: document.title,
          type: document.type,
          payload: document,
          payloadHash,
          indexFingerprint: fingerprint,
          revision: expectedRevision + 1,
        };
        let id = input.id;
        if (id) {
          const guard = await tx.materialDocument.updateMany({
            where: { id, key: document.key, revision: expectedRevision },
            data,
          });
          if (guard.count === 0) return 'conflict';
        } else {
          const created = await tx.materialDocument.create({
            data: { key: document.key, ...data },
            select: { id: true },
          });
          id = created.id;
        }
        const repo = new MemoryRepository(tx);
        const changed = blocks
          .filter(({ embedding }) => embedding !== undefined)
          .map(({ blockKey }) => blockKey);
        await tx.$executeRaw`
          DELETE FROM "memories" WHERE metadata->>'corpus' = ${materialsCorpus}
            AND metadata->>'documentId' = ${id}
            AND metadata->>'blockKey' = ANY(${[...removed, ...changed]}::text[])
        `;
        for (const block of blocks) {
          const metadata = {
            corpus: materialsCorpus,
            documentId: id,
            documentKey: document.key,
            documentTitle: document.title,
            type: document.type,
            blockKey: block.blockKey,
            blockTitle: block.blockTitle,
            embeddingInputHash: block.inputHash,
            embeddingModel: model,
            embeddingDimensions: 1536,
            indexFingerprint: fingerprint,
          };
          if (block.embedding) {
            await repo.createWithEmbedding(
              {
                memoryType: 'semantic',
                content: block.content,
                importance: 0.5,
                confidence: 1,
                metadata,
              },
              block.embedding,
            );
          } else {
            const updated = await tx.$executeRaw`
              UPDATE "memories" SET metadata = ${JSON.stringify(metadata)}::jsonb
              WHERE metadata->>'corpus' = ${materialsCorpus} AND metadata->>'documentId' = ${id}
                AND metadata->>'blockKey' = ${block.blockKey}
                AND metadata->>'embeddingInputHash' = ${block.inputHash}
                AND metadata->>'indexFingerprint' = ${fingerprint} AND embedding IS NOT NULL
            `;
            if (updated !== 1) throw new Error('Missing reusable material index row');
          }
        }
        signal.throwIfAborted();
        return 'saved';
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002' &&
        !input.id
      )
        return 'conflict';
      throw error;
    }
  }

  async remove(id: string, key: string, revision: number) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(53170485)`;
      const deleted = await tx.materialDocument.deleteMany({ where: { id, key, revision } });
      if (deleted.count === 0) return false;
      await tx.$executeRaw`
        DELETE FROM "memories" WHERE metadata->>'corpus' = ${materialsCorpus}
          AND metadata->>'documentId' = ${id}
      `;
      return true;
    });
  }
}
