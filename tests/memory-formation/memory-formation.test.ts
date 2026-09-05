import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, prisma, resetDb } from '../setup.js';
import { FakeLLMProvider } from '../../src/modules/memory-formation/fake-llm-provider.js';
import { buildExtractionPrompt } from '../../src/modules/memory-formation/extraction-prompt.js';
import { FakeEmbeddingProvider } from '../../src/modules/embeddings/fake-embedding.provider.js';
import type { EmbeddingProvider } from '../../src/modules/embeddings/embedding.provider.js';

const EMBEDDING_DIMENSIONS = 1536;

/** Wraps a FakeEmbeddingProvider so individual tests can inject failures or bad
 * output, and count calls — mirrors FakeLLMProvider's setResponse() pattern. */
class ControllableEmbeddingProvider implements EmbeddingProvider {
  callCount = 0;
  private readonly fake = new FakeEmbeddingProvider(EMBEDDING_DIMENSIONS);
  private override: ((texts: string[]) => Promise<number[][]>) | null = null;

  setOverride(fn: ((texts: string[]) => Promise<number[][]>) | null): void {
    this.override = fn;
  }

  async embed(text: string): Promise<number[]> {
    const [vector] = await this.embedBatch([text]);
    return vector as number[];
  }

  async embedBatch(texts: string[]): Promise<number[][]> {
    this.callCount++;
    if (this.override) {
      return this.override(texts);
    }
    return this.fake.embedBatch(texts);
  }
}

const EXTRACT = '/api/v1/memory/extract';
const EXTRACT_AND_SAVE = '/api/v1/memory/extract-and-save';

function conversationOf(content: string) {
  return { conversation: [{ role: 'user', content }] };
}

function extractedMemory(overrides: Record<string, unknown> = {}) {
  return {
    memoryType: 'semantic',
    content: 'User prefers TypeScript for backend development.',
    importance: 0.8,
    confidence: 0.9,
    reason: 'The user explicitly stated a technology preference.',
    ...overrides,
  };
}

describe('Memory Formation', () => {
  let app: FastifyInstance;
  let fakeLlm: FakeLLMProvider;
  let fakeEmbeddings: ControllableEmbeddingProvider;

  beforeAll(async () => {
    fakeLlm = new FakeLLMProvider();
    fakeEmbeddings = new ControllableEmbeddingProvider();
    app = await buildTestApp({
      llmProvider: fakeLlm,
      embeddingProvider: fakeEmbeddings,
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDb();
    fakeLlm.setResponse(() => ({ memories: [] }));
    fakeEmbeddings.setOverride(null);
    fakeEmbeddings.callCount = 0;
  });

  describe('prompt building', () => {
    it('includes the conversation content and requests JSON output', () => {
      const prompt = buildExtractionPrompt([{ role: 'user', content: 'I prefer TypeScript.' }]);
      expect(prompt).toContain('user: I prefer TypeScript.');
      expect(prompt).toContain('JSON');
    });
  });

  describe('POST /extract', () => {
    it('extracts a semantic memory', async () => {
      fakeLlm.setResponse(() => ({ memories: [extractedMemory({ memoryType: 'semantic' })] }));
      const res = await app.inject({
        method: 'POST',
        url: EXTRACT,
        payload: conversationOf('I prefer TypeScript for backend development.'),
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.memories).toHaveLength(1);
      expect(body.memories[0].memoryType).toBe('semantic');
      expect(body.memories[0].reason).toBeTypeOf('string');
    });

    it('extracts an episodic memory', async () => {
      fakeLlm.setResponse(() => ({
        memories: [
          extractedMemory({
            memoryType: 'episodic',
            content: 'User migrated their project from MongoDB to PostgreSQL.',
          }),
        ],
      }));
      const res = await app.inject({
        method: 'POST',
        url: EXTRACT,
        payload: conversationOf('I migrated my backend from MongoDB to PostgreSQL last month.'),
      });
      expect(res.json().memories[0].memoryType).toBe('episodic');
    });

    it('extracts a procedural memory', async () => {
      fakeLlm.setResponse(() => ({
        memories: [
          extractedMemory({
            memoryType: 'procedural',
            content: 'User wants code examples to include error handling.',
          }),
        ],
      }));
      const res = await app.inject({
        method: 'POST',
        url: EXTRACT,
        payload: conversationOf('Whenever you give me code, include error handling.'),
      });
      expect(res.json().memories[0].memoryType).toBe('procedural');
    });

    it('does not persist candidate memories', async () => {
      fakeLlm.setResponse(() => ({ memories: [extractedMemory()] }));
      await app.inject({
        method: 'POST',
        url: EXTRACT,
        payload: conversationOf('I prefer TypeScript for backend development.'),
      });
      expect(await prisma.memory.count()).toBe(0);
    });

    it('succeeds with an empty result when nothing is worth remembering', async () => {
      fakeLlm.setResponse(() => ({ memories: [] }));
      const res = await app.inject({
        method: 'POST',
        url: EXTRACT,
        payload: conversationOf('Hey, how are you?'),
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().memories).toEqual([]);
    });

    it('filters out candidates that are too short to be useful', async () => {
      fakeLlm.setResponse(() => ({ memories: [extractedMemory({ content: 'Hi' })] }));
      const res = await app.inject({
        method: 'POST',
        url: EXTRACT,
        payload: conversationOf('Hi'),
      });
      expect(res.json().memories).toEqual([]);
    });

    it('rejects a conversation with no messages', async () => {
      const res = await app.inject({
        method: 'POST',
        url: EXTRACT,
        payload: { conversation: [] },
      });
      expect(res.statusCode).toBe(400);
    });

    for (const [label, overrides] of Object.entries({
      'invalid memory type': { memoryType: 'bogus' },
      'importance > 1': { importance: 1.5 },
      'importance < 0': { importance: -0.1 },
      'confidence > 1': { confidence: 1.2 },
      'confidence < 0': { confidence: -0.2 },
      'missing content': { content: undefined },
      'missing reason': { reason: undefined },
    })) {
      it(`rejects an LLM response with ${label}`, async () => {
        fakeLlm.setResponse(() => ({ memories: [extractedMemory(overrides)] }));
        const res = await app.inject({
          method: 'POST',
          url: EXTRACT,
          payload: conversationOf('some conversation content'),
        });
        expect(res.statusCode).toBe(502);
        expect(res.json().error.code).toBe('MEMORY_EXTRACTION_FAILED');
      });
    }

    it('returns a clean error when the LLM provider throws', async () => {
      fakeLlm.setResponse(() => {
        throw new Error('upstream network failure');
      });
      const res = await app.inject({
        method: 'POST',
        url: EXTRACT,
        payload: conversationOf('some conversation content'),
      });
      expect(res.statusCode).toBe(502);
      expect(res.json()).toEqual({
        error: {
          code: 'MEMORY_EXTRACTION_FAILED',
          message: 'Unable to extract memories from the conversation.',
        },
      });
    });
  });

  describe('POST /extract-and-save', () => {
    it('persists extracted memories through the existing Memory Service', async () => {
      fakeLlm.setResponse(() => ({ memories: [extractedMemory()] }));
      const res = await app.inject({
        method: 'POST',
        url: EXTRACT_AND_SAVE,
        payload: conversationOf('I prefer TypeScript for backend development.'),
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.created).toHaveLength(1);
      expect(body.skipped).toEqual([]);

      const row = await prisma.memory.findUnique({ where: { id: body.created[0].id } });
      expect(row).not.toBeNull();
      expect(row?.content).toBe('User prefers TypeScript for backend development.');
    });

    it('creates nothing when extraction returns no candidates', async () => {
      fakeLlm.setResponse(() => ({ memories: [] }));
      const res = await app.inject({
        method: 'POST',
        url: EXTRACT_AND_SAVE,
        payload: conversationOf('Hey, how are you?'),
      });
      const body = res.json();
      expect(body.created).toEqual([]);
      expect(body.skipped).toEqual([]);
      expect(await prisma.memory.count()).toBe(0);
    });

    it('skips a memory that already exists in the database', async () => {
      fakeLlm.setResponse(() => ({
        memories: [extractedMemory({ content: 'User prefers PostgreSQL.' })],
      }));

      const first = await app.inject({
        method: 'POST',
        url: EXTRACT_AND_SAVE,
        payload: conversationOf('I prefer PostgreSQL.'),
      });
      expect(first.json().created).toHaveLength(1);

      const second = await app.inject({
        method: 'POST',
        url: EXTRACT_AND_SAVE,
        payload: conversationOf('I prefer PostgreSQL.'),
      });
      const body = second.json();
      expect(body.created).toEqual([]);
      expect(body.skipped).toEqual([{ content: 'User prefers PostgreSQL.', reason: 'duplicate' }]);
      expect(await prisma.memory.count()).toBe(1);
    });

    it('deduplicates identical candidates within the same batch', async () => {
      fakeLlm.setResponse(() => ({
        memories: [
          extractedMemory({ content: 'User prefers PostgreSQL.' }),
          extractedMemory({ content: '  user PREFERS   postgresql.  ' }),
        ],
      }));
      const res = await app.inject({
        method: 'POST',
        url: EXTRACT_AND_SAVE,
        payload: conversationOf('I prefer PostgreSQL. I prefer PostgreSQL.'),
      });
      const body = res.json();
      expect(body.created).toHaveLength(1);
      expect(body.skipped).toHaveLength(1);
      expect(await prisma.memory.count()).toBe(1);
    });

    it('creates no partial records when the LLM fails', async () => {
      fakeLlm.setResponse(() => {
        throw new Error('boom');
      });
      const res = await app.inject({
        method: 'POST',
        url: EXTRACT_AND_SAVE,
        payload: conversationOf('some conversation content'),
      });
      expect(res.statusCode).toBe(502);
      expect(await prisma.memory.count()).toBe(0);
    });
  });

  describe('embeddings', () => {
    async function hasEmbedding(id: string): Promise<boolean> {
      const rows = await prisma.$queryRaw<Array<{ hasEmbedding: boolean }>>`
        SELECT (embedding IS NOT NULL) AS "hasEmbedding" FROM memories WHERE id = ${id}::uuid
      `;
      return rows[0]?.hasEmbedding ?? false;
    }

    it('gives an accepted memory an embedding', async () => {
      fakeLlm.setResponse(() => ({ memories: [extractedMemory()] }));
      const res = await app.inject({
        method: 'POST',
        url: EXTRACT_AND_SAVE,
        payload: conversationOf('I prefer TypeScript for backend development.'),
      });
      const { created } = res.json();
      expect(await hasEmbedding(created[0].id)).toBe(true);
    });

    it('does not generate another embedding for a duplicate memory', async () => {
      fakeLlm.setResponse(() => ({
        memories: [extractedMemory({ content: 'User prefers PostgreSQL.' })],
      }));

      await app.inject({
        method: 'POST',
        url: EXTRACT_AND_SAVE,
        payload: conversationOf('I prefer PostgreSQL.'),
      });
      expect(fakeEmbeddings.callCount).toBe(1);

      await app.inject({
        method: 'POST',
        url: EXTRACT_AND_SAVE,
        payload: conversationOf('I prefer PostgreSQL.'),
      });
      expect(fakeEmbeddings.callCount).toBe(1);
      expect(await prisma.memory.count()).toBe(1);
    });

    it('does not create a partial memory when embedding generation fails', async () => {
      fakeLlm.setResponse(() => ({ memories: [extractedMemory()] }));
      fakeEmbeddings.setOverride(async () => {
        throw new Error('embedding provider is down');
      });

      const res = await app.inject({
        method: 'POST',
        url: EXTRACT_AND_SAVE,
        payload: conversationOf('I prefer TypeScript for backend development.'),
      });
      expect(res.statusCode).toBe(502);
      expect(res.json().error.code).toBe('EMBEDDING_GENERATION_FAILED');
      expect(await prisma.memory.count()).toBe(0);
    });

    it('rejects an embedding with the wrong number of dimensions', async () => {
      fakeLlm.setResponse(() => ({ memories: [extractedMemory()] }));
      fakeEmbeddings.setOverride(async (texts) => texts.map(() => [0.1, 0.2, 0.3]));

      const res = await app.inject({
        method: 'POST',
        url: EXTRACT_AND_SAVE,
        payload: conversationOf('I prefer TypeScript for backend development.'),
      });
      expect(res.statusCode).toBe(502);
      expect(res.json().error.code).toBe('EMBEDDING_DIMENSION_MISMATCH');
      expect(await prisma.memory.count()).toBe(0);
    });
  });

  describe('realistic scenarios', () => {
    it('scenario 1 — useful preference becomes a semantic memory', async () => {
      fakeLlm.setResponse(() => ({
        memories: [
          extractedMemory({
            memoryType: 'semantic',
            content: 'User prefers TypeScript for backend development.',
          }),
        ],
      }));
      const res = await app.inject({
        method: 'POST',
        url: EXTRACT,
        payload: conversationOf('I prefer TypeScript for backend development.'),
      });
      expect(res.json().memories[0].memoryType).toBe('semantic');
    });

    it('scenario 2 — important event becomes an episodic memory', async () => {
      fakeLlm.setResponse(() => ({
        memories: [
          extractedMemory({
            memoryType: 'episodic',
            content: 'User migrated their backend from MongoDB to PostgreSQL.',
          }),
        ],
      }));
      const res = await app.inject({
        method: 'POST',
        url: EXTRACT,
        payload: conversationOf('I migrated my backend from MongoDB to PostgreSQL last month.'),
      });
      expect(res.json().memories[0].memoryType).toBe('episodic');
    });

    it('scenario 3 — a stated instruction becomes a procedural memory', async () => {
      fakeLlm.setResponse(() => ({
        memories: [
          extractedMemory({
            memoryType: 'procedural',
            content: 'User wants code examples to include error handling.',
          }),
        ],
      }));
      const res = await app.inject({
        method: 'POST',
        url: EXTRACT,
        payload: conversationOf('Whenever you give me code, include error handling.'),
      });
      expect(res.json().memories[0].memoryType).toBe('procedural');
    });

    it('scenario 4 — small talk produces no memory', async () => {
      fakeLlm.setResponse(() => ({ memories: [] }));
      const res = await app.inject({
        method: 'POST',
        url: EXTRACT,
        payload: conversationOf('Hey, how are you?'),
      });
      expect(res.json().memories).toEqual([]);
    });

    it('scenario 5 — temporary state produces no memory', async () => {
      fakeLlm.setResponse(() => ({ memories: [] }));
      const res = await app.inject({
        method: 'POST',
        url: EXTRACT,
        payload: conversationOf("I'm tired today."),
      });
      expect(res.json().memories).toEqual([]);
    });

    it('scenario 6 — a question is not treated as a stated preference', async () => {
      fakeLlm.setResponse(() => ({ memories: [] }));
      const res = await app.inject({
        method: 'POST',
        url: EXTRACT,
        payload: conversationOf('Would PostgreSQL be better than MongoDB?'),
      });
      expect(res.json().memories).toEqual([]);
    });
  });
});
