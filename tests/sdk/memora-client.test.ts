import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, prisma, resetDb } from '../setup.js';
import { FakeLLMProvider } from '../../src/modules/memory-formation/fake-llm-provider.js';
import { FakeEmbeddingProvider } from '../../src/modules/embeddings/fake-embedding.provider.js';
import { MemoraClient } from '../../src/sdk/memora.client.js';
import { MemoraApiError } from '../../src/sdk/memora.errors.js';

const EMBEDDING_DIMENSIONS = 1536;

describe('MemoraClient (SDK)', () => {
  let app: FastifyInstance;
  let client: MemoraClient;
  let fakeLlm: FakeLLMProvider;

  beforeAll(async () => {
    fakeLlm = new FakeLLMProvider();
    app = await buildTestApp({
      llmProvider: fakeLlm,
      embeddingProvider: new FakeEmbeddingProvider(EMBEDDING_DIMENSIONS),
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    client = new MemoraClient({ baseUrl: `http://127.0.0.1:${port}` });
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDb();
  });

  describe('remember()', () => {
    it('extracts and persists memories from a conversation', async () => {
      fakeLlm.setResponse(() => ({
        memories: [
          {
            memoryType: 'semantic',
            content: 'The user prefers TypeScript for backend development.',
            importance: 0.9,
            confidence: 0.95,
            reason: 'stated preference',
          },
        ],
      }));

      const result = await client.remember({
        conversation: [{ role: 'user', content: 'I prefer TypeScript for backend development.' }],
      });

      expect(result.memories).toHaveLength(1);
      expect(result.memories[0]?.content).toBe('The user prefers TypeScript for backend development.');
      expect(result.memories[0]?.origin).toBe('user_stated');
      expect(result.skipped).toEqual([]);
    });
  });

  describe('recall()', () => {
    it('returns typed, ranked search results', async () => {
      fakeLlm.setResponse(() => ({
        memories: [
          {
            memoryType: 'semantic',
            content: 'The user prefers TypeScript for backend development.',
            importance: 0.9,
            confidence: 0.95,
            reason: 'stated preference',
          },
        ],
      }));
      await client.remember({ conversation: [{ role: 'user', content: 'seed' }] });

      const results = await client.recall({ query: 'What language does the user prefer for backend work?' });

      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({
        content: 'The user prefers TypeScript for backend development.',
        memoryType: 'semantic',
        origin: 'user_stated',
      });
      expect(typeof results[0]?.score).toBe('number');
    });

    it('returns an empty array rather than throwing when nothing matches', async () => {
      const results = await client.recall({ query: 'anything at all' });
      expect(results).toEqual([]);
    });
  });

  describe('forget()', () => {
    it('archives a memory rather than deleting it', async () => {
      const created = await prisma.memory.create({
        data: { memoryType: 'SEMANTIC', content: 'A memory to forget.' },
      });

      const archived = await client.forget(created.id);
      expect(archived.status).toBe('archived');

      const stillThere = await prisma.memory.findUnique({ where: { id: created.id } });
      expect(stillThere).not.toBeNull();
      expect(stillThere?.status).toBe('ARCHIVED');
    });

    it('throws a MemoraApiError for a nonexistent memory', async () => {
      await expect(client.forget('00000000-0000-0000-0000-000000000000')).rejects.toThrow(MemoraApiError);
    });
  });

  describe('getMemory()', () => {
    it('fetches a memory by id', async () => {
      const created = await prisma.memory.create({
        data: { memoryType: 'SEMANTIC', content: 'Fetch me.' },
      });

      const memory = await client.getMemory(created.id);
      expect(memory.id).toBe(created.id);
      expect(memory.content).toBe('Fetch me.');
    });

    it('throws a MemoraApiError with code MEMORY_NOT_FOUND', async () => {
      try {
        await client.getMemory('00000000-0000-0000-0000-000000000000');
        expect.unreachable('expected getMemory to throw');
      } catch (err) {
        expect(err).toBeInstanceOf(MemoraApiError);
        expect((err as MemoraApiError).code).toBe('MEMORY_NOT_FOUND');
        expect((err as MemoraApiError).statusCode).toBe(404);
      }
    });
  });

  describe('getRelatedMemories()', () => {
    it('returns directly related memories via explicit relationship edges', async () => {
      const a = await prisma.memory.create({ data: { memoryType: 'SEMANTIC', content: 'A' } });
      const b = await prisma.memory.create({ data: { memoryType: 'SEMANTIC', content: 'B' } });
      await prisma.memoryRelationship.create({
        data: { sourceMemoryId: a.id, targetMemoryId: b.id, relationshipType: 'REFINES', confidence: 0.9, reason: 'r' },
      });

      const result = await client.getRelatedMemories(a.id);
      expect(result.memoryId).toBe(a.id);
      expect(result.relatedMemories).toHaveLength(1);
      expect(result.relatedMemories[0]?.memory.id).toBe(b.id);
      expect(result.relatedMemories[0]?.relationship.type).toBe('refines');
    });

    it('respects the limit parameter', async () => {
      const a = await prisma.memory.create({ data: { memoryType: 'SEMANTIC', content: 'A' } });
      for (const content of ['B', 'C', 'D']) {
        const other = await prisma.memory.create({ data: { memoryType: 'SEMANTIC', content } });
        await prisma.memoryRelationship.create({
          data: { sourceMemoryId: a.id, targetMemoryId: other.id, relationshipType: 'COEXISTS', confidence: 0.8, reason: 'r' },
        });
      }

      const result = await client.getRelatedMemories(a.id, 2);
      expect(result.relatedMemories).toHaveLength(2);
    });
  });

  describe('reflect()', () => {
    it('derives a reflection from a set of user-stated memories', async () => {
      const a = await prisma.memory.create({ data: { memoryType: 'SEMANTIC', content: 'A fact.' } });
      const b = await prisma.memory.create({ data: { memoryType: 'SEMANTIC', content: 'Another fact.' } });

      fakeLlm.setResponse((prompt) =>
        prompt.includes('Memories:')
          ? {
              reflection: {
                content: 'A combined pattern.',
                importance: 0.7,
                confidence: 0.8,
                reason: 'supported by both facts',
                evidenceMemoryIds: [a.id, b.id],
              },
            }
          : { memories: [] },
      );

      const result = await client.reflect({ memoryIds: [a.id, b.id] });
      expect(result.memory?.content).toBe('A combined pattern.');
      expect(result.memory?.origin).toBe('llm_derived');
      expect(result.evidence.map((e) => e.id).sort()).toEqual([a.id, b.id].sort());
    });

    it('surfaces a declined reflection without throwing', async () => {
      const a = await prisma.memory.create({ data: { memoryType: 'SEMANTIC', content: 'A fact.' } });
      const b = await prisma.memory.create({ data: { memoryType: 'SEMANTIC', content: 'Unrelated fact.' } });

      fakeLlm.setResponse((prompt) =>
        prompt.includes('Memories:')
          ? { reflection: null, reason: 'No meaningful pattern.' }
          : { memories: [] },
      );

      const result = await client.reflect({ memoryIds: [a.id, b.id] });
      expect(result.memory).toBeNull();
      expect(result.reason).toBe('No meaningful pattern.');
    });
  });

  describe('network errors', () => {
    it('throws MemoraApiError with the server error code, not a generic error', async () => {
      try {
        await client.recall({ query: '   ' });
        expect.unreachable('expected recall to throw for a blank query');
      } catch (err) {
        expect(err).toBeInstanceOf(MemoraApiError);
        expect((err as MemoraApiError).statusCode).toBe(400);
      }
    });
  });
});
