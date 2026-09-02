import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, prisma, resetDb } from '../setup.js';
import { FakeLLMProvider } from '../memory-formation/fake-llm-provider.js';
import { FakeEmbeddingProvider } from '../../src/modules/embeddings/fake-embedding.provider.js';

const EMBEDDING_DIMENSIONS = 1536;
const SEARCH = '/api/v1/memories/search';
const EXTRACT_AND_SAVE = '/api/v1/memory/extract-and-save';

const FIXTURES = {
  typescript: {
    memoryType: 'semantic',
    content: 'The user prefers TypeScript for backend development.',
    importance: 0.9,
    confidence: 0.98,
    reason: 'stated preference',
  },
  hiking: {
    memoryType: 'semantic',
    content: 'The user enjoys hiking on weekends.',
    importance: 0.4,
    confidence: 0.85,
    reason: 'stated preference',
  },
  migration: {
    memoryType: 'episodic',
    content: 'The user migrated a project from MongoDB to PostgreSQL.',
    importance: 0.7,
    confidence: 0.9,
    reason: 'stated event',
  },
};

describe('Semantic memory search', () => {
  let app: FastifyInstance;
  let fakeLlm: FakeLLMProvider;

  beforeAll(async () => {
    fakeLlm = new FakeLLMProvider();
    app = await buildTestApp({
      llmProvider: fakeLlm,
      embeddingProvider: new FakeEmbeddingProvider(EMBEDDING_DIMENSIONS),
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDb();
  });

  async function seed(...memories: Array<(typeof FIXTURES)[keyof typeof FIXTURES]>) {
    fakeLlm.setResponse(() => ({ memories }));
    const res = await app.inject({
      method: 'POST',
      url: EXTRACT_AND_SAVE,
      payload: { conversation: [{ role: 'user', content: 'seed conversation' }] },
    });
    return res.json().created as Array<{ id: string }>;
  }

  it('ranks the topically related memory above unrelated ones', async () => {
    await seed(FIXTURES.typescript, FIXTURES.hiking, FIXTURES.migration);

    const res = await app.inject({
      method: 'POST',
      url: SEARCH,
      payload: { query: 'What programming language does the user like for backend work?' },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.query).toBe('What programming language does the user like for backend work?');
    expect(body.memories[0].content).toBe(FIXTURES.typescript.content);
    expect(body.memories[0].similarity).toBeGreaterThan(body.memories[1].similarity);
  });

  it('retrieves the hiking memory for a weekend-activity query', async () => {
    await seed(FIXTURES.typescript, FIXTURES.hiking, FIXTURES.migration);

    const res = await app.inject({
      method: 'POST',
      url: SEARCH,
      payload: { query: 'What does the user do on weekends?' },
    });

    expect(res.json().memories[0].content).toBe(FIXTURES.hiking.content);
  });

  it('filters results by memoryType', async () => {
    await seed(FIXTURES.typescript, FIXTURES.hiking, FIXTURES.migration);

    const res = await app.inject({
      method: 'POST',
      url: SEARCH,
      payload: { query: 'backend', memoryType: 'episodic' },
    });

    const body = res.json();
    expect(body.memories).toHaveLength(1);
    expect(body.memories[0].memoryType).toBe('episodic');
  });

  it('respects the limit parameter', async () => {
    await seed(FIXTURES.typescript, FIXTURES.hiking, FIXTURES.migration);

    const res = await app.inject({
      method: 'POST',
      url: SEARCH,
      payload: { query: 'the user', limit: 1 },
    });

    expect(res.json().memories).toHaveLength(1);
  });

  it('excludes results below minSimilarity', async () => {
    await seed(FIXTURES.typescript, FIXTURES.hiking, FIXTURES.migration);

    const res = await app.inject({
      method: 'POST',
      url: SEARCH,
      payload: {
        query: 'completely unrelated gibberish about spacecraft engines',
        minSimilarity: 0.99,
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().memories).toEqual([]);
  });

  it('returns an empty list rather than an error when nothing is stored', async () => {
    const res = await app.inject({
      method: 'POST',
      url: SEARCH,
      payload: { query: 'anything at all' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().memories).toEqual([]);
  });

  it('never returns memories without an embedding, and does not crash', async () => {
    const manual = await app.inject({
      method: 'POST',
      url: '/api/v1/memories',
      payload: { memoryType: 'semantic', content: 'A manually created memory with no embedding.' },
    });
    expect(manual.statusCode).toBe(201);

    const res = await app.inject({
      method: 'POST',
      url: SEARCH,
      payload: { query: 'A manually created memory with no embedding.' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().memories).toEqual([]);
  });

  describe('validation', () => {
    it('rejects an empty query', async () => {
      const res = await app.inject({ method: 'POST', url: SEARCH, payload: { query: '  ' } });
      expect(res.statusCode).toBe(400);
    });

    it('rejects a limit above the maximum', async () => {
      const res = await app.inject({
        method: 'POST',
        url: SEARCH,
        payload: { query: 'x', limit: 1000 },
      });
      expect(res.statusCode).toBe(400);
    });

    it('rejects a minSimilarity outside 0..1', async () => {
      const res = await app.inject({
        method: 'POST',
        url: SEARCH,
        payload: { query: 'x', minSimilarity: 1.5 },
      });
      expect(res.statusCode).toBe(400);
    });

    it('rejects an invalid memoryType', async () => {
      const res = await app.inject({
        method: 'POST',
        url: SEARCH,
        payload: { query: 'x', memoryType: 'bogus' },
      });
      expect(res.statusCode).toBe(400);
    });
  });
});
