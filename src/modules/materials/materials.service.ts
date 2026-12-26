import { createHash } from 'node:crypto';
import { AppError, EmbeddingGenerationError } from '../../common/errors/app-error.js';
import type { EmbeddingProvider } from '../embeddings/embedding.provider.js';
import { assertValidEmbedding } from '../embeddings/embedding.types.js';
import type { MemorySearchService } from '../memories/memory-search.service.js';
import { materialsCorpus, MaterialsRepository, type IndexBlock } from './materials.repository.js';
import type { MaterialBlock, MaterialDocument, MaterialsQuery } from './materials.schema.js';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const indexText = ({ title, body }: MaterialBlock) => `${title}\n\n${body}`;
const revisionConflict = () =>
  new AppError(409, 'REVISION_CONFLICT', 'Read the current revision before retrying.');
const reindexRequired = () =>
  new AppError(
    409,
    'REINDEX_REQUIRED',
    'Embedding configuration changed. Reindex and calibrate before use.',
  );
const notFound = () => new AppError(404, 'MATERIAL_NOT_FOUND', 'Material document not found.');

export class MaterialsService {
  private readonly fingerprint: string;

  constructor(
    private readonly repo: MaterialsRepository,
    private readonly provider: EmbeddingProvider,
    private readonly model: string,
    private readonly searchService: MemorySearchService,
  ) {
    this.fingerprint = JSON.stringify({
      model,
      dimensions: 1536,
      serialization: 'title-blank-line-body-v1',
    });
  }

  list() {
    return this.repo.list();
  }

  async get(key: string) {
    const row = await this.repo.find(key);
    if (!row) throw notFound();
    return { revision: row.revision, document: row.payload as MaterialDocument };
  }

  async put(document: MaterialDocument, expectedRevision: number, signal: AbortSignal) {
    const { key } = document;
    const payloadHash = hash(JSON.stringify(document));
    const current = await this.repo.find(key);
    const same = (row: typeof current) =>
      row?.payloadHash === payloadHash && row.indexFingerprint === this.fingerprint;
    const unchanged = (revision: number) => ({
      key,
      revision,
      changed: false,
      embeddingCounts: { generated: 0, reused: document.blocks.length, removed: 0 },
    });

    if (await this.repo.hasOtherFingerprint(this.fingerprint)) throw reindexRequired();
    if (current && same(current)) return unchanged(current.revision);
    if ((current?.revision ?? 0) !== expectedRevision) throw revisionConflict();

    const previous = new Map(
      (current?.payload as MaterialDocument | undefined)?.blocks.map((block) => [
        block.key,
        hash(indexText(block)),
      ]),
    );
    const blocks: IndexBlock[] = document.blocks.map((block) => {
      const content = indexText(block);
      return { blockKey: block.key, blockTitle: block.title, content, inputHash: hash(content) };
    });
    const changed = blocks.filter((block) => previous.get(block.blockKey) !== block.inputHash);
    const currentKeys = new Set(blocks.map(({ blockKey }) => blockKey));
    const removed = [...previous.keys()].filter((blockKey) => !currentKeys.has(blockKey));
    signal.throwIfAborted();
    if (changed.length) {
      try {
        const vectors = await this.provider.embedBatch(
          changed.map(({ content }) => content),
          signal,
        );
        if (vectors.length !== changed.length) throw new Error('Invalid vector count');
        for (const [index, block] of changed.entries()) {
          const vector = vectors[index]!;
          assertValidEmbedding(vector, 1536);
          block.embedding = vector;
        }
      } catch {
        signal.throwIfAborted();
        throw new EmbeddingGenerationError();
      }
    }
    signal.throwIfAborted();
    const result = await this.repo.save(
      {
        document,
        expectedRevision,
        id: current?.id,
        payloadHash,
        fingerprint: this.fingerprint,
        model: this.model,
        blocks,
        removed,
      },
      signal,
    );
    if (result === 'fingerprint') throw reindexRequired();
    if (result === 'conflict') {
      const committed = await this.repo.find(key);
      if (committed && same(committed)) return unchanged(committed.revision);
      throw revisionConflict();
    }
    return {
      key,
      revision: expectedRevision + 1,
      changed: true,
      embeddingCounts: {
        generated: changed.length,
        reused: blocks.length - changed.length,
        removed: removed.length,
      },
    };
  }

  async remove(key: string, expectedRevision: number) {
    const current = await this.repo.find(key);
    if (!current) throw notFound();
    if (
      current.revision !== expectedRevision ||
      !(await this.repo.remove(current.id, key, expectedRevision))
    ) {
      throw revisionConflict();
    }
    return { key, removed: true };
  }

  async search(
    { query, type, answeredOnly, preferredTags }: MaterialsQuery,
    cutoff: number,
    signal: AbortSignal,
  ) {
    if (await this.repo.hasOtherFingerprint(this.fingerprint)) throw reindexRequired();
    const result = await this.searchService.search(
      { query, limit: 50, includeScores: false },
      signal,
      {
        corpus: materialsCorpus,
        indexFingerprint: this.fingerprint,
        materialType: type,
        answeredOnly,
        preferredTags,
      },
    );
    const seen = new Set<string>();
    return {
      snippets: result.memories
        .filter(({ similarity, metadata }) => {
          if (similarity < cutoff) return false;
          const { documentKey, blockKey } = metadata as { documentKey: string; blockKey: string };
          const key = JSON.stringify([documentKey, blockKey]);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .slice(0, 3)
        .map(({ content, metadata }) => {
          const { documentKey, documentTitle, blockKey, blockTitle, type } = metadata as {
            documentKey: string;
            documentTitle: string;
            blockKey: string;
            blockTitle: string;
            type: string;
          };
          return {
            text: content.slice(0, 2000),
            truncated: content.length > 2000,
            documentKey,
            documentTitle,
            blockKey,
            blockTitle,
            type,
          };
        }),
    };
  }
}
