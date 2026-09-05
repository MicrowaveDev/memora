import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, prisma, resetDb } from '../setup.js';
import { FakeLLMProvider } from '../../src/modules/memory-formation/fake-llm-provider.js';
import { FakeEmbeddingProvider } from '../../src/modules/embeddings/fake-embedding.provider.js';
import { MemoryRepository } from '../../src/modules/memories/memory.repository.js';

const EMBEDDING_DIMENSIONS = 1536;
const SEARCH = '/api/v1/memories/search';
const EXTRACT_AND_SAVE = '/api/v1/memory/extract-and-save';
const MEMORIES = '/api/v1/memories';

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

describe('Hybrid memory search', () => {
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

  async function seedEmbedded(...memories: Array<(typeof FIXTURES)[keyof typeof FIXTURES]>) {
    fakeLlm.setResponse(() => ({ memories }));
    const res = await app.inject({
      method: 'POST',
      url: EXTRACT_AND_SAVE,
      payload: { conversation: [{ role: 'user', content: 'seed conversation' }] },
    });
    return res.json().created as Array<{ id: string }>;
  }

  async function createPlain(memoryType: string, content: string, overrides: Record<string, unknown> = {}) {
    const res = await app.inject({
      method: 'POST',
      url: MEMORIES,
      payload: { memoryType, content, ...overrides },
    });
    return res.json() as { id: string };
  }

  it('ranks the topically related memory above unrelated ones', async () => {
    await seedEmbedded(FIXTURES.typescript, FIXTURES.hiking, FIXTURES.migration);

    const res = await app.inject({
      method: 'POST',
      url: SEARCH,
      payload: { query: 'What programming language does the user like for backend work?' },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.query).toBe('What programming language does the user like for backend work?');
    expect(body.memories[0].content).toBe(FIXTURES.typescript.content);
    expect(body.memories[0].score).toBeGreaterThan(body.memories[1].score);
  });

  it('retrieves the hiking memory for a weekend-activity query', async () => {
    await seedEmbedded(FIXTURES.typescript, FIXTURES.hiking, FIXTURES.migration);

    const res = await app.inject({
      method: 'POST',
      url: SEARCH,
      payload: { query: 'What does the user do on weekends?' },
    });

    expect(res.json().memories[0].content).toBe(FIXTURES.hiking.content);
  });

  it('filters results by memoryType', async () => {
    await seedEmbedded(FIXTURES.typescript, FIXTURES.hiking, FIXTURES.migration);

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
    await seedEmbedded(FIXTURES.typescript, FIXTURES.hiking, FIXTURES.migration);

    const res = await app.inject({
      method: 'POST',
      url: SEARCH,
      payload: { query: 'the user', limit: 1 },
    });

    expect(res.json().memories).toHaveLength(1);
  });

  it('excludes results below minSimilarity (Phase 3, applied to the semantic signal)', async () => {
    await seedEmbedded(FIXTURES.typescript, FIXTURES.hiking, FIXTURES.migration);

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

  it('excludes results below minScore (Phase 4, applied to the final hybrid score)', async () => {
    await seedEmbedded(FIXTURES.typescript, FIXTURES.hiking, FIXTURES.migration);

    const res = await app.inject({
      method: 'POST',
      url: SEARCH,
      payload: {
        query: 'completely unrelated gibberish about spacecraft engines',
        minScore: 0.99,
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

  it('does not crash on memories without an embedding, and can still find them by keyword', async () => {
    const manual = await createPlain('semantic', 'A manually created memory with no embedding.');

    const res = await app.inject({
      method: 'POST',
      url: SEARCH,
      payload: { query: 'A manually created memory with no embedding.', includeScores: true },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    // No embedding -> excluded from the semantic candidate pool, but full-text
    // search on `content` doesn't need one, so it's still findable.
    expect(body.memories[0].id).toBe(manual.id);
    expect(body.memories[0].similarity).toBe(0);
    expect(body.memories[0].scoreBreakdown.semantic).toBe(0);
    expect(body.memories[0].scoreBreakdown.keyword).toBeGreaterThan(0);
  });

  describe('ranking signals', () => {
    it('scenario 1 — an exact keyword match contributes a strong keyword score', async () => {
      await createPlain('semantic', 'The user prefers TypeScript for backend development.');
      await createPlain('semantic', 'The user enjoys hiking on weekends.');

      const res = await app.inject({
        method: 'POST',
        url: SEARCH,
        payload: { query: 'TypeScript', includeScores: true },
      });

      const body = res.json();
      expect(body.memories[0].content).toBe('The user prefers TypeScript for backend development.');
      expect(body.memories[0].scoreBreakdown.keyword).toBe(1);
    });

    it('scenario 2 — a paraphrased query contributes semantic score without a keyword match', async () => {
      await seedEmbedded(FIXTURES.typescript);

      const res = await app.inject({
        method: 'POST',
        url: SEARCH,
        payload: {
          query: 'What programming language does the user like for backend work?',
          includeScores: true,
        },
      });

      const body = res.json();
      expect(body.memories[0].scoreBreakdown.semantic).toBeGreaterThan(0);
      expect(body.memories[0].scoreBreakdown.keyword).toBe(0);
    });

    it('scenario 4 — importance affects ranking between similarly relevant memories', async () => {
      await createPlain('semantic', 'The user prefers Rust for systems programming.', {
        importance: 0.95,
        confidence: 0.9,
      });
      await createPlain('semantic', 'The user prefers Rust for systems programming.', {
        importance: 0.2,
        confidence: 0.9,
      });

      const res = await app.inject({
        method: 'POST',
        url: SEARCH,
        payload: { query: 'Rust systems programming' },
      });

      const body = res.json();
      expect(body.memories).toHaveLength(2);
      expect(body.memories[0].importance).toBe(0.95);
      expect(body.memories[1].importance).toBe(0.2);
    });

    it('scenario 5 — confidence affects ranking between similarly relevant memories', async () => {
      await createPlain('semantic', 'The user prefers Zig for embedded programming.', {
        importance: 0.6,
        confidence: 0.95,
      });
      await createPlain('semantic', 'The user prefers Zig for embedded programming.', {
        importance: 0.6,
        confidence: 0.4,
      });

      const res = await app.inject({
        method: 'POST',
        url: SEARCH,
        payload: { query: 'Zig embedded programming' },
      });

      const body = res.json();
      expect(body.memories).toHaveLength(2);
      expect(body.memories[0].confidence).toBe(0.95);
      expect(body.memories[1].confidence).toBe(0.4);
    });

    it('scenario 6 — recency affects ranking between similarly relevant memories', async () => {
      const recent = await createPlain('semantic', 'The user prefers Kotlin for Android development.', {
        importance: 0.6,
        confidence: 0.9,
      });
      const old = await createPlain('semantic', 'The user prefers Kotlin for Android development.', {
        importance: 0.6,
        confidence: 0.9,
      });
      await prisma.$executeRaw`UPDATE memories SET created_at = NOW() - INTERVAL '200 days' WHERE id = ${old.id}::uuid`;

      const res = await app.inject({
        method: 'POST',
        url: SEARCH,
        payload: { query: 'Kotlin Android development' },
      });

      const body = res.json();
      expect(body.memories).toHaveLength(2);
      expect(body.memories[0].id).toBe(recent.id);
      expect(body.memories[1].id).toBe(old.id);
    });

    it('scenario 7 — merges semantic-only, keyword-only, and both-signal candidates without duplicates', async () => {
      const query = 'container orchestration platform';

      const both = (
        await seedEmbedded({
          memoryType: 'semantic',
          content: 'The user uses a container orchestration platform daily.',
          importance: 0.6,
          confidence: 0.9,
          reason: 'stated',
        })
      )[0] as { id: string };

      // No embedding at all -> structurally guaranteed absent from semantic candidates.
      const keywordOnly = await createPlain(
        'semantic',
        'The team migrated their platform to a new container orchestration system.',
      );

      // Shares only "platform" with the query (one of three AND-ed lexemes), so
      // plainto_tsquery's required container & orchestration terms are missing
      // -> structurally guaranteed absent from keyword candidates. Embedded, so
      // the shared word still gives it a non-zero fake-embedding similarity.
      const semanticOnly = (
        await seedEmbedded({
          memoryType: 'semantic',
          content: 'The user prefers a lightweight platform for scripting.',
          importance: 0.6,
          confidence: 0.9,
          reason: 'stated',
        })
      )[0] as { id: string };

      const res = await app.inject({
        method: 'POST',
        url: SEARCH,
        payload: { query, limit: 10, includeScores: true },
      });

      const body = res.json();
      const ids = body.memories.map((m: { id: string }) => m.id);

      expect(ids).toContain(both.id);
      expect(ids).toContain(keywordOnly.id);
      expect(ids).toContain(semanticOnly.id);
      expect(ids.filter((id: string) => id === both.id)).toHaveLength(1);

      const bothResult = body.memories.find((m: { id: string }) => m.id === both.id);
      const keywordOnlyResult = body.memories.find((m: { id: string }) => m.id === keywordOnly.id);
      const semanticOnlyResult = body.memories.find((m: { id: string }) => m.id === semanticOnly.id);

      // "both" and "keywordOnly" both satisfy the AND-query, so both are
      // structurally in the keyword result set — but min-max normalization is
      // relative, so the weaker of the two raw ts_rank scores legitimately
      // normalizes to 0 (this is the documented normalizeMinMax behavior, not
      // a bug). What's guaranteed regardless of which one ranks higher:
      expect(bothResult.scoreBreakdown.semantic).toBeGreaterThan(0);
      expect(keywordOnlyResult.scoreBreakdown.semantic).toBe(0);
      expect(Math.max(bothResult.scoreBreakdown.keyword, keywordOnlyResult.scoreBreakdown.keyword)).toBe(1);
      expect(semanticOnlyResult.scoreBreakdown.semantic).toBeGreaterThan(0);
      expect(semanticOnlyResult.scoreBreakdown.keyword).toBe(0);
    });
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

    it('rejects a minScore outside 0..1', async () => {
      const res = await app.inject({
        method: 'POST',
        url: SEARCH,
        payload: { query: 'x', minScore: -0.1 },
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

    it('omits scoreBreakdown when includeScores is not set', async () => {
      await createPlain('semantic', 'The user prefers TypeScript.');
      const res = await app.inject({ method: 'POST', url: SEARCH, payload: { query: 'TypeScript' } });
      expect(res.json().memories[0].scoreBreakdown).toBeUndefined();
    });
  });

  describe('origin (Phase 7)', () => {
    const memoryRepo = new MemoryRepository(prisma);
    const embeddingProvider = new FakeEmbeddingProvider(EMBEDDING_DIMENSIONS);

    async function createOrigin(content: string, origin: 'user_stated' | 'llm_derived') {
      const embedding = await embeddingProvider.embed(content);
      return memoryRepo.createWithEmbedding(
        { memoryType: 'semantic', content, importance: 0.6, confidence: 0.9, origin },
        embedding,
      );
    }

    it('exposes origin: user_stated on a plain search result', async () => {
      await createOrigin('The user prefers TypeScript for backend development.', 'user_stated');
      const res = await app.inject({
        method: 'POST',
        url: SEARCH,
        payload: { query: 'What language does the user prefer for backend work?' },
      });
      expect(res.json().memories[0].origin).toBe('user_stated');
    });

    it('exposes origin: llm_derived on a reflection-shaped search result, and keeps reflections searchable', async () => {
      await createOrigin(
        'The user is focused on TypeScript-based backend development with PostgreSQL.',
        'llm_derived',
      );
      const res = await app.inject({
        method: 'POST',
        url: SEARCH,
        payload: { query: 'What language does the user prefer for backend work?' },
      });
      expect(res.json().memories).toHaveLength(1);
      expect(res.json().memories[0].origin).toBe('llm_derived');
    });

    it('does not let the origin penalty overwhelm a genuinely more relevant LLM_DERIVED memory', async () => {
      const query = 'What does the user use for backend development?';
      await createOrigin('The user enjoys hiking on weekends.', 'user_stated'); // barely relevant
      await createOrigin('The user uses TypeScript and PostgreSQL for backend development.', 'llm_derived'); // highly relevant

      const res = await app.inject({ method: 'POST', url: SEARCH, payload: { query } });
      const body = res.json();
      expect(body.memories[0].origin).toBe('llm_derived');
    });

    it('applies only a modest penalty: a USER_STATED memory edges out an equally-relevant LLM_DERIVED one', async () => {
      const content = 'The user uses TypeScript and PostgreSQL for backend development.';
      await createOrigin(content, 'llm_derived');
      await createOrigin(content, 'user_stated');

      const res = await app.inject({
        method: 'POST',
        url: SEARCH,
        payload: { query: 'What does the user use for backend development?', includeScores: true },
      });
      const body = res.json();
      expect(body.memories).toHaveLength(2);
      expect(body.memories[0].origin).toBe('user_stated');
      // Modest: the two scores stay close despite the tie-break.
      const [first, second] = body.memories;
      expect(first.score - second.score).toBeLessThan(0.1);
    });
  });
});
