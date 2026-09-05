import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, prisma, resetDb } from '../setup.js';
import { FakeLLMProvider } from '../../src/modules/memory-formation/fake-llm-provider.js';
import { FakeEmbeddingProvider } from '../../src/modules/embeddings/fake-embedding.provider.js';
import type { EmbeddingProvider } from '../../src/modules/embeddings/embedding.provider.js';
import type { MemoryOrigin, MemoryStatus } from '../../src/prisma-client.js';

const EMBEDDING_DIMENSIONS = 1536;
const MEMORIES = '/api/v1/memories';
const REFLECT = '/api/v1/memories/reflect';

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
    if (this.override) return this.override(texts);
    return this.fake.embedBatch(texts);
  }
}

type CreatedMemory = { id: string; content: string };

async function createMemory(
  content: string,
  overrides: { status?: MemoryStatus; origin?: MemoryOrigin } = {},
) {
  return prisma.memory.create({
    data: {
      memoryType: 'SEMANTIC',
      content,
      status: overrides.status ?? 'ACTIVE',
      origin: overrides.origin ?? 'USER_STATED',
    },
  });
}

function reflectionOf(evidenceIds: string[], overrides: Record<string, unknown> = {}) {
  return {
    reflection: {
      content: 'The user is focused on TypeScript-based backend development.',
      importance: 0.78,
      confidence: 0.86,
      reason: 'Supported by the supplied memories.',
      evidenceMemoryIds: evidenceIds,
      ...overrides,
    },
  };
}

describe('Reflection (Phase 7)', () => {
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

  async function reflect(body: Record<string, unknown>) {
    return app.inject({ method: 'POST', url: REFLECT, payload: body });
  }

  async function memoryCount(): Promise<number> {
    return prisma.memory.count();
  }

  describe('origin', () => {
    it('defaults an existing/manually-created memory to USER_STATED', async () => {
      const a = await createMemory('A');
      const res = await app.inject({ method: 'GET', url: `${MEMORIES}/${a.id}` });
      expect(res.json().origin).toBe('user_stated');
    });

    it('POST /memories always creates a USER_STATED memory', async () => {
      const res = await app.inject({
        method: 'POST',
        url: MEMORIES,
        payload: { memoryType: 'semantic', content: 'Manual memory.' },
      });
      expect(res.json().origin).toBe('user_stated');
    });
  });

  describe('POST /memories/reflect', () => {
    it('creates a reflection from valid user-stated memories', async () => {
      const a = await createMemory('The user prefers TypeScript for backend development.');
      const b = await createMemory('The user is building services using Fastify.');
      const c = await createMemory('The user moved a backend from MongoDB to PostgreSQL.');

      fakeLlm.setResponse((prompt) =>
        prompt.includes('Memories:') ? reflectionOf([a.id, b.id, c.id]) : { memories: [] },
      );

      const res = await reflect({ memoryIds: [a.id, b.id, c.id] });
      expect(res.statusCode).toBe(201);
      const body = res.json();
      expect(body.memory.content).toBe('The user is focused on TypeScript-based backend development.');
      expect(body.memory.memoryType).toBe('semantic');
      expect(body.memory.origin).toBe('llm_derived');
      expect(body.memory.status).toBe('active');
      expect(body.evidence.map((e: CreatedMemory) => e.id).sort()).toEqual([a.id, b.id, c.id].sort());
    });

    it('generates a real, searchable embedding for the reflection', async () => {
      const a = await createMemory('The user prefers TypeScript.');
      const b = await createMemory('The user prefers strongly-typed languages.');
      fakeLlm.setResponse((prompt) => (prompt.includes('Memories:') ? reflectionOf([a.id, b.id]) : { memories: [] }));

      const res = await reflect({ memoryIds: [a.id, b.id] });
      const reflectionId = res.json().memory.id;

      const rows = await prisma.$queryRaw<Array<{ has_embedding: boolean }>>`
        SELECT embedding IS NOT NULL AS has_embedding FROM memories WHERE id = ${reflectionId}::uuid
      `;
      expect(rows[0]?.has_embedding).toBe(true);
    });

    it('records a DERIVED_FROM relationship to every cited evidence memory', async () => {
      const a = await createMemory('A fact.');
      const b = await createMemory('Another fact.');
      fakeLlm.setResponse((prompt) => (prompt.includes('Memories:') ? reflectionOf([a.id, b.id]) : { memories: [] }));

      const res = await reflect({ memoryIds: [a.id, b.id] });
      const reflectionId = res.json().memory.id;

      const rels = await prisma.memoryRelationship.findMany({ where: { sourceMemoryId: reflectionId } });
      expect(rels).toHaveLength(2);
      expect(rels.every((r) => r.relationshipType === 'DERIVED_FROM')).toBe(true);
      expect(rels.map((r) => r.targetMemoryId).sort()).toEqual([a.id, b.id].sort());
    });

    it('creates the reflection memory and its relationships together (atomic pairing)', async () => {
      const a = await createMemory('A fact.');
      const b = await createMemory('Another fact.');
      fakeLlm.setResponse((prompt) => (prompt.includes('Memories:') ? reflectionOf([a.id, b.id]) : { memories: [] }));

      const before = await memoryCount();
      const res = await reflect({ memoryIds: [a.id, b.id] });
      const after = await memoryCount();

      expect(after).toBe(before + 1);
      const rels = await prisma.memoryRelationship.findMany({ where: { sourceMemoryId: res.json().memory.id } });
      expect(rels).toHaveLength(2);
    });

    it('rejects evidence IDs outside the supplied memory set, and persists nothing', async () => {
      const a = await createMemory('A fact.');
      const b = await createMemory('Another fact.');
      fakeLlm.setResponse((prompt) =>
        prompt.includes('Memories:')
          ? reflectionOf(['00000000-0000-0000-0000-000000000000'])
          : { memories: [] },
      );

      const before = await memoryCount();
      const res = await reflect({ memoryIds: [a.id, b.id] });

      expect(res.statusCode).toBe(502);
      expect(res.json().error.code).toBe('REFLECTION_EVIDENCE_INVALID');
      expect(await memoryCount()).toBe(before);
    });

    it('rejects an ARCHIVED source memory', async () => {
      const a = await createMemory('A fact.');
      const b = await createMemory('Archived fact.', { status: 'ARCHIVED' });

      const res = await reflect({ memoryIds: [a.id, b.id] });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('MEMORY_NOT_ACTIVE');
    });

    it('rejects a SUPERSEDED source memory', async () => {
      const a = await createMemory('A fact.');
      const b = await createMemory('Superseded fact.', { status: 'SUPERSEDED' });

      const res = await reflect({ memoryIds: [a.id, b.id] });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('MEMORY_NOT_ACTIVE');
    });

    it('rejects an LLM_DERIVED source memory (no recursive reflection)', async () => {
      const a = await createMemory('A fact.');
      const priorReflection = await createMemory('A previous reflection.', { origin: 'LLM_DERIVED' });

      const res = await reflect({ memoryIds: [a.id, priorReflection.id] });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('REFLECTION_SOURCE_INVALID');
    });

    it('rejects reflecting on an actual prior reflection end to end', async () => {
      const a = await createMemory('The user prefers TypeScript.');
      const b = await createMemory('The user prefers strongly-typed languages.');
      fakeLlm.setResponse((prompt) => (prompt.includes('Memories:') ? reflectionOf([a.id, b.id]) : { memories: [] }));
      const firstReflection = (await reflect({ memoryIds: [a.id, b.id] })).json().memory;

      const c = await createMemory('The user also prefers PostgreSQL.');
      const res = await reflect({ memoryIds: [firstReflection.id, c.id] });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('REFLECTION_SOURCE_INVALID');
    });

    it('handles an empty reflection without persisting anything', async () => {
      const a = await createMemory('A fact.');
      const b = await createMemory('An unrelated fact.');
      fakeLlm.setResponse((prompt) =>
        prompt.includes('Memories:')
          ? { reflection: null, reason: 'The selected memories do not contain a meaningful common pattern.' }
          : { memories: [] },
      );

      const before = await memoryCount();
      const res = await reflect({ memoryIds: [a.id, b.id] });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.memory).toBeNull();
      expect(body.reason).toBe('The selected memories do not contain a meaningful common pattern.');
      expect(await memoryCount()).toBe(before);
    });

    it('leaves the database unchanged when the LLM call fails', async () => {
      const a = await createMemory('A fact.');
      const b = await createMemory('Another fact.');
      fakeLlm.setResponse((prompt) => {
        if (prompt.includes('Memories:')) throw new Error('LLM is down');
        return { memories: [] };
      });

      const before = await memoryCount();
      const res = await reflect({ memoryIds: [a.id, b.id] });

      expect(res.statusCode).toBe(502);
      expect(res.json().error.code).toBe('REFLECTION_GENERATION_FAILED');
      expect(await memoryCount()).toBe(before);
      expect((await prisma.memory.findUnique({ where: { id: a.id } }))?.status).toBe('ACTIVE');
    });

    it('leaves the database unchanged when embedding generation fails after the LLM succeeds', async () => {
      const a = await createMemory('A fact.');
      const b = await createMemory('Another fact.');
      fakeLlm.setResponse((prompt) => (prompt.includes('Memories:') ? reflectionOf([a.id, b.id]) : { memories: [] }));
      fakeEmbeddings.setOverride(() => {
        throw new Error('embedding provider is down');
      });

      const before = await memoryCount();
      const res = await reflect({ memoryIds: [a.id, b.id] });

      expect(res.statusCode).toBe(502);
      expect(res.json().error.code).toBe('REFLECTION_EMBEDDING_FAILED');
      expect(await memoryCount()).toBe(before);
    });

    it('rejects duplicate source memory ids', async () => {
      const a = await createMemory('A fact.');
      const res = await reflect({ memoryIds: [a.id, a.id] });
      expect(res.statusCode).toBe(400);
    });

    it('enforces a minimum of 2 source memories', async () => {
      const a = await createMemory('A fact.');
      const res = await reflect({ memoryIds: [a.id] });
      expect(res.statusCode).toBe(400);
    });

    it('enforces a maximum source-memory count', async () => {
      const memories = await Promise.all(Array.from({ length: 21 }, (_, i) => createMemory(`fact ${i}`)));
      const res = await reflect({ memoryIds: memories.map((m) => m.id) });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('POST /memories/reflect with includeGraph', () => {
    it('expands a single seed memory into its bounded neighborhood and reflects on it', async () => {
      const a = await createMemory('The user prefers TypeScript.');
      const b = await createMemory('The user is building services using Fastify.');
      const c = await createMemory('The user uses PostgreSQL for backend projects.');
      await prisma.memoryRelationship.create({
        data: { sourceMemoryId: a.id, targetMemoryId: b.id, relationshipType: 'COEXISTS', confidence: 0.8, reason: 'r' },
      });
      await prisma.memoryRelationship.create({
        data: { sourceMemoryId: a.id, targetMemoryId: c.id, relationshipType: 'COEXISTS', confidence: 0.8, reason: 'r' },
      });

      let capturedPrompt = '';
      fakeLlm.setResponse((prompt) => {
        if (!prompt.includes('Memories:')) return { memories: [] };
        capturedPrompt = prompt;
        return reflectionOf([a.id, b.id, c.id]);
      });

      const res = await reflect({ memoryIds: [a.id], includeGraph: true, depth: 2, maxNodes: 20 });
      expect(res.statusCode).toBe(201);
      expect(capturedPrompt).toContain(a.content);
      expect(capturedPrompt).toContain(b.content);
      expect(capturedPrompt).toContain(c.content);
      expect(res.json().evidence.map((e: CreatedMemory) => e.id).sort()).toEqual([a.id, b.id, c.id].sort());
    });

    it('only selects ACTIVE, USER_STATED memories from the expanded graph', async () => {
      const a = await createMemory('Seed memory.');
      const b = await createMemory('Active user-stated neighbor.');
      const archived = await createMemory('Archived neighbor.', { status: 'ARCHIVED' });
      const derived = await createMemory('LLM-derived neighbor.', { origin: 'LLM_DERIVED' });
      for (const other of [b, archived, derived]) {
        await prisma.memoryRelationship.create({
          data: { sourceMemoryId: a.id, targetMemoryId: other.id, relationshipType: 'COEXISTS', confidence: 0.8, reason: 'r' },
        });
      }

      let capturedPrompt = '';
      fakeLlm.setResponse((prompt) => {
        if (!prompt.includes('Memories:')) return { memories: [] };
        capturedPrompt = prompt;
        return reflectionOf([a.id, b.id]);
      });

      const res = await reflect({ memoryIds: [a.id], includeGraph: true, depth: 2, maxNodes: 20 });
      expect(res.statusCode).toBe(201);
      expect(capturedPrompt).not.toContain(archived.content);
      expect(capturedPrompt).not.toContain(derived.content);
    });

    it('respects the requested depth when expanding', async () => {
      const a = await createMemory('A');
      const b = await createMemory('B');
      const c = await createMemory('C');
      await prisma.memoryRelationship.create({
        data: { sourceMemoryId: a.id, targetMemoryId: b.id, relationshipType: 'COEXISTS', confidence: 0.8, reason: 'r' },
      });
      await prisma.memoryRelationship.create({
        data: { sourceMemoryId: b.id, targetMemoryId: c.id, relationshipType: 'COEXISTS', confidence: 0.8, reason: 'r' },
      });

      let capturedPrompt = '';
      fakeLlm.setResponse((prompt) => {
        if (!prompt.includes('Memories:')) return { memories: [] };
        capturedPrompt = prompt;
        return reflectionOf([a.id, b.id]);
      });

      const res = await reflect({ memoryIds: [a.id], includeGraph: true, depth: 1, maxNodes: 20 });
      expect(res.statusCode).toBe(201);
      expect(capturedPrompt).toContain('A');
      expect(capturedPrompt).toContain('B');
      expect(capturedPrompt).not.toContain('id: ' + c.id);
    });

    it('respects maxNodes when expanding', async () => {
      const a = await createMemory('Seed');
      const neighbors = await Promise.all(Array.from({ length: 10 }, (_, i) => createMemory(`Neighbor ${i}`)));
      for (const n of neighbors) {
        await prisma.memoryRelationship.create({
          data: { sourceMemoryId: a.id, targetMemoryId: n.id, relationshipType: 'COEXISTS', confidence: 0.8, reason: 'r' },
        });
      }

      let capturedPrompt = '';
      fakeLlm.setResponse((prompt) => {
        if (!prompt.includes('Memories:')) return { memories: [] };
        capturedPrompt = prompt;
        const evidenceIds = [...capturedPrompt.matchAll(/- id: ([0-9a-f-]+)/g)].map((m) => m[1] as string);
        return reflectionOf(evidenceIds);
      });

      const res = await reflect({ memoryIds: [a.id], includeGraph: true, depth: 2, maxNodes: 3 });
      expect(res.statusCode).toBe(201);
      const idLines = capturedPrompt.match(/- id: /g) ?? [];
      expect(idLines.length).toBeLessThanOrEqual(3);
    });

    it('creates exactly one reflection, never one per graph node', async () => {
      const a = await createMemory('Seed');
      const b = await createMemory('Neighbor B');
      const c = await createMemory('Neighbor C');
      await prisma.memoryRelationship.create({
        data: { sourceMemoryId: a.id, targetMemoryId: b.id, relationshipType: 'COEXISTS', confidence: 0.8, reason: 'r' },
      });
      await prisma.memoryRelationship.create({
        data: { sourceMemoryId: a.id, targetMemoryId: c.id, relationshipType: 'COEXISTS', confidence: 0.8, reason: 'r' },
      });
      fakeLlm.setResponse((prompt) => (prompt.includes('Memories:') ? reflectionOf([a.id, b.id, c.id]) : { memories: [] }));

      const before = await memoryCount();
      await reflect({ memoryIds: [a.id], includeGraph: true, depth: 2, maxNodes: 20 });
      expect(await memoryCount()).toBe(before + 1);
    });

    it('requires exactly one seed id when includeGraph is true', async () => {
      const a = await createMemory('A');
      const b = await createMemory('B');
      const res = await reflect({ memoryIds: [a.id, b.id], includeGraph: true });
      expect(res.statusCode).toBe(400);
    });
  });
});
