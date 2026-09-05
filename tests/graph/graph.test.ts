import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, prisma, resetDb } from '../setup.js';
import type { MemoryOrigin, MemoryRelationshipType, MemoryStatus } from '../../src/prisma-client.js';

const MEMORIES = '/api/v1/memories';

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

async function link(
  sourceId: string,
  targetId: string,
  relationshipType: MemoryRelationshipType = 'COEXISTS',
  confidence = 0.9,
  reason = 'test relationship',
) {
  return prisma.memoryRelationship.create({
    data: { sourceMemoryId: sourceId, targetMemoryId: targetId, relationshipType, confidence, reason },
  });
}

describe('Memory graph (Phase 7)', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildTestApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDb();
  });

  async function getGraph(id: string, query = '') {
    return app.inject({ method: 'GET', url: `${MEMORIES}/${id}/graph${query}` });
  }

  describe('GET /:id/graph', () => {
    it('returns the root memory even with no relationships', async () => {
      const a = await createMemory('A');
      const res = await getGraph(a.id);

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.rootMemoryId).toBe(a.id);
      expect(body.nodes).toHaveLength(1);
      expect(body.nodes[0].id).toBe(a.id);
      expect(body.relationships).toEqual([]);
    });

    it('depth=1 returns only direct neighbors', async () => {
      const a = await createMemory('A');
      const b = await createMemory('B');
      const c = await createMemory('C');
      await link(a.id, b.id);
      await link(b.id, c.id);

      const res = await getGraph(a.id, '?depth=1');
      const body = res.json();
      const ids = body.nodes.map((n: { id: string }) => n.id).sort();
      expect(ids).toEqual([a.id, b.id].sort());
      expect(body.relationships).toHaveLength(1);
    });

    it('depth=2 returns second-level neighbors', async () => {
      const a = await createMemory('A');
      const b = await createMemory('B');
      const c = await createMemory('C');
      await link(a.id, b.id);
      await link(b.id, c.id);

      const res = await getGraph(a.id, '?depth=2');
      const body = res.json();
      const ids = body.nodes.map((n: { id: string }) => n.id).sort();
      expect(ids).toEqual([a.id, b.id, c.id].sort());
      expect(body.relationships).toHaveLength(2);
    });

    it('respects the depth limit beyond depth=2', async () => {
      const [a, b, c, d, e] = await Promise.all([
        createMemory('A'),
        createMemory('B'),
        createMemory('C'),
        createMemory('D'),
        createMemory('E'),
      ]);
      await link(a.id, b.id);
      await link(b.id, c.id);
      await link(c.id, d.id);
      await link(d.id, e.id);

      const res = await getGraph(a.id, '?depth=2');
      const ids = res.json().nodes.map((n: { id: string }) => n.id);
      expect(ids).toHaveLength(3);
      expect(ids).toEqual(expect.arrayContaining([a.id, b.id, c.id]));
      expect(ids).not.toContain(d.id);
      expect(ids).not.toContain(e.id);
    });

    it('respects maxNodes, always keeping the root', async () => {
      const a = await createMemory('A');
      const neighbors = await Promise.all(
        ['B', 'C', 'D', 'E', 'F'].map((content) => createMemory(content)),
      );
      await Promise.all(neighbors.map((n) => link(a.id, n.id)));

      const res = await getGraph(a.id, '?depth=2&maxNodes=3');
      const ids = res.json().nodes.map((n: { id: string }) => n.id);
      expect(ids).toHaveLength(3);
      expect(ids).toContain(a.id);
    });

    it('does not infinite-loop on a cycle, and includes every node exactly once', async () => {
      const a = await createMemory('A');
      const b = await createMemory('B');
      const c = await createMemory('C');
      await link(a.id, b.id);
      await link(b.id, c.id);
      await link(c.id, a.id);

      const res = await getGraph(a.id, '?depth=5&maxNodes=200');
      const ids = res.json().nodes.map((n: { id: string }) => n.id);
      expect(ids.sort()).toEqual([a.id, b.id, c.id].sort());
      expect(new Set(ids).size).toBe(ids.length);
    });

    it('deduplicates a node reachable via two different relationships to it', async () => {
      const a = await createMemory('A');
      const b = await createMemory('B');
      await link(a.id, b.id, 'SUPERSEDES');
      await link(a.id, b.id, 'COEXISTS');

      const res = await getGraph(a.id, '?depth=1');
      const body = res.json();
      expect(body.nodes).toHaveLength(2);
      expect(body.relationships).toHaveLength(2);
    });

    it('traverses an incoming relationship (root is the target)', async () => {
      const a = await createMemory('A');
      const b = await createMemory('B');
      await link(b.id, a.id, 'SUPERSEDES'); // b -> a, starting traversal from a

      const res = await getGraph(a.id, '?depth=1');
      const ids = res.json().nodes.map((n: { id: string }) => n.id);
      expect(ids.sort()).toEqual([a.id, b.id].sort());
    });

    it('traverses an outgoing relationship (root is the source)', async () => {
      const a = await createMemory('A');
      const b = await createMemory('B');
      await link(a.id, b.id, 'SUPERSEDES'); // a -> b, starting traversal from a

      const res = await getGraph(a.id, '?depth=1');
      const ids = res.json().nodes.map((n: { id: string }) => n.id);
      expect(ids.sort()).toEqual([a.id, b.id].sort());
    });

    it('excludes an ARCHIVED neighbor', async () => {
      const a = await createMemory('A');
      const b = await createMemory('B', { status: 'ARCHIVED' });
      await link(a.id, b.id);

      const res = await getGraph(a.id, '?depth=1');
      const body = res.json();
      expect(body.nodes.map((n: { id: string }) => n.id)).toEqual([a.id]);
      expect(body.relationships).toEqual([]);
    });

    it('excludes a SUPERSEDED neighbor', async () => {
      const a = await createMemory('A');
      const b = await createMemory('B', { status: 'SUPERSEDED' });
      await link(a.id, b.id);

      const res = await getGraph(a.id, '?depth=1');
      const body = res.json();
      expect(body.nodes.map((n: { id: string }) => n.id)).toEqual([a.id]);
      expect(body.relationships).toEqual([]);
    });

    it('rejects an out-of-range depth', async () => {
      const a = await createMemory('A');
      expect((await getGraph(a.id, '?depth=6')).statusCode).toBe(400);
      expect((await getGraph(a.id, '?depth=0')).statusCode).toBe(400);
    });

    it('rejects an out-of-range maxNodes', async () => {
      const a = await createMemory('A');
      expect((await getGraph(a.id, '?maxNodes=201')).statusCode).toBe(400);
      expect((await getGraph(a.id, '?maxNodes=0')).statusCode).toBe(400);
    });

    it('returns 404 for a nonexistent root memory', async () => {
      const res = await getGraph('00000000-0000-0000-0000-000000000000');
      expect(res.statusCode).toBe(404);
    });
  });

  describe('GET /:id/related', () => {
    async function getRelated(id: string, query = '') {
      return app.inject({ method: 'GET', url: `${MEMORIES}/${id}/related${query}` });
    }

    it('returns a directly related memory (root as source)', async () => {
      const a = await createMemory('A');
      const b = await createMemory('B');
      await link(a.id, b.id, 'REFINES', 0.91, 'adds detail');

      const res = await getRelated(a.id);
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.memoryId).toBe(a.id);
      expect(body.relatedMemories).toHaveLength(1);
      expect(body.relatedMemories[0]).toMatchObject({
        memory: { id: b.id, content: 'B' },
        relationship: { type: 'refines', confidence: 0.91, reason: 'adds detail' },
      });
    });

    it('returns a directly related memory (root as target, i.e. incoming)', async () => {
      const a = await createMemory('A');
      const b = await createMemory('B');
      await link(b.id, a.id, 'SUPERSEDES');

      const res = await getRelated(a.id);
      const body = res.json();
      expect(body.relatedMemories).toHaveLength(1);
      expect(body.relatedMemories[0].memory.id).toBe(b.id);
    });

    it('excludes archived and superseded related memories', async () => {
      const a = await createMemory('A');
      const archived = await createMemory('Archived', { status: 'ARCHIVED' });
      const superseded = await createMemory('Superseded', { status: 'SUPERSEDED' });
      await link(a.id, archived.id);
      await link(a.id, superseded.id);

      const res = await getRelated(a.id);
      expect(res.json().relatedMemories).toEqual([]);
    });

    it('respects the limit parameter', async () => {
      const a = await createMemory('A');
      const neighbors = await Promise.all(
        ['B', 'C', 'D', 'E'].map((content) => createMemory(content)),
      );
      await Promise.all(neighbors.map((n) => link(a.id, n.id)));

      const res = await getRelated(a.id, '?limit=2');
      expect(res.json().relatedMemories).toHaveLength(2);
    });

    it('does not perform semantic search — an unrelated memory never appears', async () => {
      const a = await createMemory('The user prefers TypeScript.');
      await createMemory('The user prefers TypeScript for backend development.');

      const res = await getRelated(a.id);
      expect(res.json().relatedMemories).toEqual([]);
    });

    it('returns 404 for a nonexistent memory', async () => {
      const res = await getRelated('00000000-0000-0000-0000-000000000000');
      expect(res.statusCode).toBe(404);
    });
  });
});
