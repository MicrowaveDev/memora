import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, prisma, resetDb } from '../setup.js';

const BASE = '/api/v1/memories';

describe('Memory API', () => {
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

  const create = (body: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: BASE, payload: body });

  describe('create', () => {
    it('creates a semantic memory', async () => {
      const res = await create({ memoryType: 'semantic', content: 'User prefers PostgreSQL.' });
      expect(res.statusCode).toBe(201);
      const body = res.json();
      expect(body.memoryType).toBe('semantic');
      expect(body.importance).toBe(0.5);
      expect(body.confidence).toBe(1);
      expect(body.id).toBeTypeOf('string');
    });

    it('creates an episodic memory', async () => {
      const res = await create({
        memoryType: 'episodic',
        content: 'User migrated their project from MongoDB to PostgreSQL.',
      });
      expect(res.statusCode).toBe(201);
      expect(res.json().memoryType).toBe('episodic');
    });

    it('creates a procedural memory', async () => {
      const res = await create({
        memoryType: 'procedural',
        content: 'Always run tests before creating a pull request.',
        importance: 0.8,
        confidence: 0.9,
        metadata: { source: 'conversation' },
      });
      expect(res.statusCode).toBe(201);
      const body = res.json();
      expect(body.memoryType).toBe('procedural');
      expect(body.metadata).toEqual({ source: 'conversation' });
    });
  });

  describe('validation', () => {
    it('rejects empty content', async () => {
      const res = await create({ memoryType: 'semantic', content: '' });
      expect(res.statusCode).toBe(400);
    });

    it('rejects whitespace-only content', async () => {
      const res = await create({ memoryType: 'semantic', content: '   ' });
      expect(res.statusCode).toBe(400);
    });

    it('rejects invalid memory type', async () => {
      const res = await create({ memoryType: 'bogus', content: 'hello' });
      expect(res.statusCode).toBe(400);
    });

    it('rejects importance < 0', async () => {
      const res = await create({ memoryType: 'semantic', content: 'x', importance: -0.1 });
      expect(res.statusCode).toBe(400);
    });

    it('rejects importance > 1', async () => {
      const res = await create({ memoryType: 'semantic', content: 'x', importance: 1.1 });
      expect(res.statusCode).toBe(400);
    });

    it('rejects confidence < 0', async () => {
      const res = await create({ memoryType: 'semantic', content: 'x', confidence: -0.1 });
      expect(res.statusCode).toBe(400);
    });

    it('rejects confidence > 1', async () => {
      const res = await create({ memoryType: 'semantic', content: 'x', confidence: 1.1 });
      expect(res.statusCode).toBe(400);
    });

    it('rejects content over 10,000 characters', async () => {
      const res = await create({ memoryType: 'semantic', content: 'a'.repeat(10_001) });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('read', () => {
    it('gets an existing memory', async () => {
      const created = (await create({ memoryType: 'semantic', content: 'find me' })).json();
      const res = await app.inject({ method: 'GET', url: `${BASE}/${created.id}` });
      expect(res.statusCode).toBe(200);
      expect(res.json().id).toBe(created.id);
    });

    it('returns 404 for a nonexistent memory', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `${BASE}/00000000-0000-0000-0000-000000000000`,
      });
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('MEMORY_NOT_FOUND');
    });
  });

  describe('list', () => {
    beforeEach(async () => {
      for (let i = 0; i < 3; i++) {
        await create({ memoryType: 'semantic', content: `semantic ${i}` });
      }
      await create({ memoryType: 'episodic', content: 'episodic 0' });
    });

    it('lists memories with default pagination', async () => {
      const res = await app.inject({ method: 'GET', url: BASE });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.total).toBe(4);
      expect(body.limit).toBe(20);
      expect(body.offset).toBe(0);
      expect(body.items).toHaveLength(4);
    });

    it('paginates results', async () => {
      const res = await app.inject({ method: 'GET', url: `${BASE}?limit=2&offset=1` });
      const body = res.json();
      expect(body.items).toHaveLength(2);
      expect(body.limit).toBe(2);
      expect(body.offset).toBe(1);
      expect(body.total).toBe(4);
    });

    it('filters by memory type', async () => {
      const res = await app.inject({ method: 'GET', url: `${BASE}?memoryType=episodic` });
      const body = res.json();
      expect(body.total).toBe(1);
      expect(body.items[0].memoryType).toBe('episodic');
    });

    it('accepts the maximum limit of 100', async () => {
      const res = await app.inject({ method: 'GET', url: `${BASE}?limit=100` });
      expect(res.statusCode).toBe(200);
      expect(res.json().limit).toBe(100);
    });

    it('rejects a limit over 100', async () => {
      const res = await app.inject({ method: 'GET', url: `${BASE}?limit=101` });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('update', () => {
    it('updates content', async () => {
      const created = (await create({ memoryType: 'semantic', content: 'old' })).json();
      const res = await app.inject({
        method: 'PATCH',
        url: `${BASE}/${created.id}`,
        payload: { content: 'new' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().content).toBe('new');
    });

    it('updates importance', async () => {
      const created = (await create({ memoryType: 'semantic', content: 'x' })).json();
      const res = await app.inject({
        method: 'PATCH',
        url: `${BASE}/${created.id}`,
        payload: { importance: 0.95 },
      });
      expect(res.json().importance).toBe(0.95);
    });

    it('updates confidence', async () => {
      const created = (await create({ memoryType: 'semantic', content: 'x' })).json();
      const res = await app.inject({
        method: 'PATCH',
        url: `${BASE}/${created.id}`,
        payload: { confidence: 0.3 },
      });
      expect(res.json().confidence).toBe(0.3);
    });

    it('only changes provided fields on a partial update', async () => {
      const created = (
        await create({ memoryType: 'semantic', content: 'x', importance: 0.7, confidence: 0.6 })
      ).json();
      const res = await app.inject({
        method: 'PATCH',
        url: `${BASE}/${created.id}`,
        payload: { content: 'y' },
      });
      const body = res.json();
      expect(body.content).toBe('y');
      expect(body.importance).toBe(0.7);
      expect(body.confidence).toBe(0.6);
    });

    it('returns 404 when updating a nonexistent memory', async () => {
      const res = await app.inject({
        method: 'PATCH',
        url: `${BASE}/00000000-0000-0000-0000-000000000000`,
        payload: { content: 'y' },
      });
      expect(res.statusCode).toBe(404);
    });
  });

  describe('delete', () => {
    it('deletes an existing memory', async () => {
      const created = (await create({ memoryType: 'semantic', content: 'x' })).json();
      const res = await app.inject({ method: 'DELETE', url: `${BASE}/${created.id}` });
      expect(res.statusCode).toBe(204);

      const getRes = await app.inject({ method: 'GET', url: `${BASE}/${created.id}` });
      expect(getRes.statusCode).toBe(404);
    });

    it('returns 404 when deleting a nonexistent memory', async () => {
      const res = await app.inject({
        method: 'DELETE',
        url: `${BASE}/00000000-0000-0000-0000-000000000000`,
      });
      expect(res.statusCode).toBe(404);
    });
  });

  describe('persistence', () => {
    it('persists created memories to PostgreSQL', async () => {
      const created = (await create({ memoryType: 'semantic', content: 'persisted' })).json();
      const row = await prisma.memory.findUnique({ where: { id: created.id } });
      expect(row).not.toBeNull();
      expect(row?.content).toBe('persisted');
    });
  });
});
