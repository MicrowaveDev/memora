import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, prisma, resetDb } from '../setup.js';
import { FakeLLMProvider } from '../../src/modules/memory-formation/fake-llm-provider.js';
import { FakeEmbeddingProvider } from '../../src/modules/embeddings/fake-embedding.provider.js';
import type { EmbeddingProvider } from '../../src/modules/embeddings/embedding.provider.js';

const EMBEDDING_DIMENSIONS = 1536;
const MEMORIES = '/api/v1/memories';
const CONSOLIDATE = '/api/v1/memories/consolidate';

/** Mirrors memory-formation.test.ts's ControllableEmbeddingProvider so
 * consolidation atomicity tests can inject an embedding failure on demand. */
class ControllableEmbeddingProvider implements EmbeddingProvider {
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
    if (this.override) {
      return this.override(texts);
    }
    return this.fake.embedBatch(texts);
  }
}

type CreatedMemory = { id: string; content: string; status: string };

function consolidationResult(overrides: Record<string, unknown> = {}) {
  return {
    content: 'The user prefers TypeScript and uses it for backend development.',
    memoryType: 'semantic',
    importance: 0.8,
    confidence: 0.9,
    reason: 'merged duplicate preference statements',
    ...overrides,
  };
}

describe('Memory consolidation (Phase 6)', () => {
  let app: FastifyInstance;
  let fakeLlm: FakeLLMProvider;
  let fakeEmbeddings: ControllableEmbeddingProvider;

  beforeAll(async () => {
    fakeLlm = new FakeLLMProvider();
    fakeEmbeddings = new ControllableEmbeddingProvider();
    app = await buildTestApp({ llmProvider: fakeLlm, embeddingProvider: fakeEmbeddings });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDb();
    fakeEmbeddings.setOverride(null);
    fakeLlm.setResponse(() => ({ memories: [] }));
  });

  async function createPlain(content: string): Promise<CreatedMemory> {
    const res = await app.inject({
      method: 'POST',
      url: MEMORIES,
      payload: { memoryType: 'semantic', content },
    });
    return res.json() as CreatedMemory;
  }

  async function getMemory(id: string): Promise<CreatedMemory> {
    const res = await app.inject({ method: 'GET', url: `${MEMORIES}/${id}` });
    return res.json() as CreatedMemory;
  }

  it('consolidates two active memories into one, archives the sources, and records provenance', async () => {
    const a = await createPlain('The user prefers TypeScript.');
    const b = await createPlain('The user really likes using TypeScript for backend work.');

    fakeLlm.setResponse((prompt: string) =>
      prompt.includes('Source memories:') ? consolidationResult() : { memories: [] },
    );

    const res = await app.inject({
      method: 'POST',
      url: CONSOLIDATE,
      payload: { memoryIds: [a.id, b.id] },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.memory.content).toBe(consolidationResult().content);
    expect(body.memory.status).toBe('active');
    expect(body.consolidatedFrom.sort()).toEqual([a.id, b.id].sort());

    expect((await getMemory(a.id)).status).toBe('archived');
    expect((await getMemory(b.id)).status).toBe('archived');

    const rels = await prisma.memoryRelationship.findMany({
      where: { sourceMemoryId: body.memory.id },
    });
    expect(rels).toHaveLength(2);
    expect(rels.every((r) => r.relationshipType === 'CONSOLIDATES')).toBe(true);
    expect(rels.map((r) => r.targetMemoryId).sort()).toEqual([a.id, b.id].sort());
  });

  it('rejects fewer than 2 memory ids', async () => {
    const a = await createPlain('Solo memory.');
    const res = await app.inject({ method: 'POST', url: CONSOLIDATE, payload: { memoryIds: [a.id] } });
    expect(res.statusCode).toBe(400);
  });

  it('rejects duplicate ids that collapse below the minimum distinct count', async () => {
    const a = await createPlain('Solo memory.');
    const res = await app.inject({
      method: 'POST',
      url: CONSOLIDATE,
      payload: { memoryIds: [a.id, a.id] },
    });
    expect(res.statusCode).toBe(400);
  });

  it('returns 404 when a memory id does not exist', async () => {
    const a = await createPlain('Memory A.');
    const res = await app.inject({
      method: 'POST',
      url: CONSOLIDATE,
      payload: { memoryIds: [a.id, '00000000-0000-0000-0000-000000000000'] },
    });
    expect(res.statusCode).toBe(404);
  });

  it('rejects consolidation when a memory is not ACTIVE', async () => {
    const a = await createPlain('Memory A.');
    const b = await createPlain('Memory B.');
    await app.inject({ method: 'POST', url: `${MEMORIES}/${b.id}/archive` });

    const res = await app.inject({
      method: 'POST',
      url: CONSOLIDATE,
      payload: { memoryIds: [a.id, b.id] },
    });
    expect(res.statusCode).toBe(400);
    expect((await getMemory(a.id)).status).toBe('active');
  });

  it('leaves no partial state when the LLM call fails', async () => {
    const a = await createPlain('Memory A.');
    const b = await createPlain('Memory B.');
    fakeLlm.setResponse((prompt: string) => {
      if (prompt.includes('Source memories:')) {
        throw new Error('LLM is down');
      }
      return { memories: [] };
    });

    const res = await app.inject({
      method: 'POST',
      url: CONSOLIDATE,
      payload: { memoryIds: [a.id, b.id] },
    });

    expect(res.statusCode).toBe(502);
    expect((await getMemory(a.id)).status).toBe('active');
    expect((await getMemory(b.id)).status).toBe('active');
    expect((await prisma.memory.count())).toBe(2);
  });

  it('leaves no partial state when embedding generation fails after the LLM succeeds', async () => {
    const a = await createPlain('Memory A.');
    const b = await createPlain('Memory B.');
    fakeLlm.setResponse((prompt: string) =>
      prompt.includes('Source memories:') ? consolidationResult() : { memories: [] },
    );
    fakeEmbeddings.setOverride(() => {
      throw new Error('embedding provider is down');
    });

    const res = await app.inject({
      method: 'POST',
      url: CONSOLIDATE,
      payload: { memoryIds: [a.id, b.id] },
    });

    expect(res.statusCode).toBe(502);
    expect((await getMemory(a.id)).status).toBe('active');
    expect((await getMemory(b.id)).status).toBe('active');
    expect((await prisma.memory.count())).toBe(2);
  });
});
