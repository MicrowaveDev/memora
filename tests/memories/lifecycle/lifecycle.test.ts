import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, prisma, resetDb } from '../../setup.js';
import { FakeEmbeddingProvider } from '../../../src/modules/embeddings/fake-embedding.provider.js';
import { MemoryRepository } from '../../../src/modules/memories/memory.repository.js';
import { LifecycleService } from '../../../src/modules/memories/lifecycle/lifecycle.service.js';
import type { LifecycleConfig } from '../../../src/modules/memories/lifecycle/lifecycle.types.js';

const EMBEDDING_DIMENSIONS = 1536;
const MEMORIES = '/api/v1/memories';
const SEARCH = '/api/v1/memories/search';
const DAY_MS = 24 * 60 * 60 * 1000;

const LIFECYCLE_CONFIG: LifecycleConfig = {
  reinforcementAmount: 0.05,
  maxStrength: 2.0,
  decayDays: 30,
  archiveAfterDays: 90,
  archiveStrengthThreshold: 0.25,
  importanceProtectionThreshold: 0.8,
  batchSize: 100,
};

describe('Memory lifecycle', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildTestApp({ embeddingProvider: new FakeEmbeddingProvider(EMBEDDING_DIMENSIONS) });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDb();
  });

  async function createPlain(content: string, overrides: Record<string, unknown> = {}) {
    const res = await app.inject({
      method: 'POST',
      url: MEMORIES,
      payload: { memoryType: 'semantic', content, ...overrides },
    });
    return res.json() as { id: string };
  }

  async function get(id: string) {
    const res = await app.inject({ method: 'GET', url: `${MEMORIES}/${id}` });
    return res.json();
  }

  describe('defaults', () => {
    it('gives a newly created memory the correct lifecycle defaults', async () => {
      const memory = await createPlain('The user prefers Elixir for concurrent systems.');
      expect(memory).toMatchObject({
        accessCount: 0,
        lastAccessedAt: null,
        strength: 1,
        status: 'active',
      });
    });
  });

  describe('access tracking and reinforcement', () => {
    it('increments accessCount and sets lastAccessedAt when returned by search', async () => {
      const memory = await createPlain('The user prefers Elixir for concurrent systems.');

      const searchRes = await app.inject({
        method: 'POST',
        url: SEARCH,
        payload: { query: 'Elixir concurrent systems' },
      });
      expect(searchRes.json().memories.map((m: { id: string }) => m.id)).toContain(memory.id);

      const after = await get(memory.id);
      expect(after.accessCount).toBe(1);
      expect(after.lastAccessedAt).not.toBeNull();
      expect(after.strength).toBeCloseTo(1.05, 10);
    });

    it('reinforces strength further on repeated access', async () => {
      const memory = await createPlain('The user prefers Nim for scripting.');
      const search = () =>
        app.inject({ method: 'POST', url: SEARCH, payload: { query: 'Nim scripting' } });

      await search();
      expect((await get(memory.id)).strength).toBeCloseTo(1.05, 10);

      await search();
      expect((await get(memory.id)).strength).toBeCloseTo(1.1, 10);

      await search();
      expect((await get(memory.id)).strength).toBeCloseTo(1.15, 10);
    });

    it('does not count a memory matched by both semantic and keyword signals twice', async () => {
      const memory = await createPlain('The user prefers Go for backend services.');

      const res = await app.inject({
        method: 'POST',
        url: SEARCH,
        payload: { query: 'Go backend services' },
      });
      const ids = res.json().memories.map((m: { id: string }) => m.id);
      expect(ids.filter((id: string) => id === memory.id)).toHaveLength(1);

      const after = await get(memory.id);
      expect(after.accessCount).toBe(1);
    });

    it('does not reinforce memories that were not returned', async () => {
      const memory = await createPlain('The user enjoys pottery on weekends.');

      await app.inject({
        method: 'POST',
        url: SEARCH,
        payload: { query: 'a completely different unrelated topic entirely', minScore: 0.99 },
      });

      const after = await get(memory.id);
      expect(after.accessCount).toBe(0);
      expect(after.strength).toBe(1);
    });
  });

  describe('archived memories and retrieval', () => {
    it('excludes archived memories from search', async () => {
      const memory = await createPlain('The user prefers Haskell for functional programming.');
      await app.inject({ method: 'POST', url: `${MEMORIES}/${memory.id}/archive` });

      const res = await app.inject({
        method: 'POST',
        url: SEARCH,
        payload: { query: 'Haskell functional programming' },
      });
      const ids = res.json().memories.map((m: { id: string }) => m.id);
      expect(ids).not.toContain(memory.id);
    });

    it('excludes archived memories from the default list, but includes them with ?status=archived', async () => {
      const memory = await createPlain('The user prefers Erlang for fault tolerance.');
      await app.inject({ method: 'POST', url: `${MEMORIES}/${memory.id}/archive` });

      const defaultList = await app.inject({ method: 'GET', url: MEMORIES });
      expect(defaultList.json().items.map((m: { id: string }) => m.id)).not.toContain(memory.id);

      const archivedList = await app.inject({ method: 'GET', url: `${MEMORIES}?status=archived` });
      expect(archivedList.json().items.map((m: { id: string }) => m.id)).toContain(memory.id);
    });
  });

  describe('manual archive and restore', () => {
    it('archives an active memory', async () => {
      const memory = await createPlain('The user prefers Swift for iOS development.');
      const res = await app.inject({ method: 'POST', url: `${MEMORIES}/${memory.id}/archive` });
      expect(res.statusCode).toBe(200);
      expect(res.json().status).toBe('archived');
    });

    it('restores an archived memory to active, and it becomes searchable again', async () => {
      const memory = await createPlain('The user prefers Dart for cross-platform apps.');
      await app.inject({ method: 'POST', url: `${MEMORIES}/${memory.id}/archive` });

      const restoreRes = await app.inject({ method: 'POST', url: `${MEMORIES}/${memory.id}/restore` });
      expect(restoreRes.statusCode).toBe(200);
      expect(restoreRes.json().status).toBe('active');

      const searchRes = await app.inject({
        method: 'POST',
        url: SEARCH,
        payload: { query: 'Dart cross-platform apps' },
      });
      expect(searchRes.json().memories.map((m: { id: string }) => m.id)).toContain(memory.id);
    });

    it('preserves accessCount across archive and restore', async () => {
      const memory = await createPlain('The user prefers Julia for numerical computing.');
      await app.inject({
        method: 'POST',
        url: SEARCH,
        payload: { query: 'Julia numerical computing' },
      });
      expect((await get(memory.id)).accessCount).toBe(1);

      await app.inject({ method: 'POST', url: `${MEMORIES}/${memory.id}/archive` });
      await app.inject({ method: 'POST', url: `${MEMORIES}/${memory.id}/restore` });

      expect((await get(memory.id)).accessCount).toBe(1);
    });

    it('returns 404 when archiving a nonexistent memory', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `${MEMORIES}/00000000-0000-0000-0000-000000000000/archive`,
      });
      expect(res.statusCode).toBe(404);
    });

    it('returns 404 when restoring a nonexistent memory', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `${MEMORIES}/00000000-0000-0000-0000-000000000000/restore`,
      });
      expect(res.statusCode).toBe(404);
    });
  });

  describe('lifecycle stats', () => {
    it('reports active, archived, neverAccessed, and averageAccessCount', async () => {
      await createPlain('The user prefers Scala for JVM development.');
      await createPlain('The user prefers Crystal for compiled scripting.');
      const c = await createPlain('The user prefers OCaml for type-safe systems.');
      await app.inject({ method: 'POST', url: `${MEMORIES}/${c.id}/archive` });
      await app.inject({
        method: 'POST',
        url: SEARCH,
        payload: { query: 'Scala JVM development' },
      });

      const stats = await app.inject({ method: 'GET', url: `${MEMORIES}/lifecycle/stats` });
      const body = stats.json();
      expect(body.active).toBe(2);
      expect(body.archived).toBe(1);
      expect(body.neverAccessed).toBe(2); // the archived one + the un-searched-for one
      expect(body.averageAccessCount).toBeGreaterThan(0);
    });
  });

  describe('lifecycle maintenance', () => {
    const repo = new MemoryRepository(prisma);
    const lifecycleService = new LifecycleService(repo, LIFECYCLE_CONFIG);

    async function backdate(id: string, fields: { lastAccessedAt?: Date; createdAt?: Date; strength?: number; importance?: number }) {
      await prisma.memory.update({ where: { id }, data: fields });
    }

    it('archives a memory that is old, weak, and unimportant', async () => {
      const memory = await createPlain('An old, rarely useful fact.', { importance: 0.3 });
      await backdate(memory.id, {
        strength: 0.2,
        lastAccessedAt: new Date(Date.now() - 200 * DAY_MS),
      });

      const result = await lifecycleService.runMaintenance();
      expect(result.archived).toBe(1);
      expect((await get(memory.id)).status).toBe('archived');
    });

    it('does not archive a recent memory even if weak', async () => {
      const memory = await createPlain('A recent low-importance note.', { importance: 0.3 });
      await backdate(memory.id, { strength: 0.1, lastAccessedAt: new Date() });

      await lifecycleService.runMaintenance();
      expect((await get(memory.id)).status).toBe('active');
    });

    it('protects a highly important memory even if old and weak', async () => {
      const memory = await createPlain('A critical user preference.', { importance: 0.95 });
      await backdate(memory.id, {
        strength: 0.05,
        lastAccessedAt: new Date(Date.now() - 500 * DAY_MS),
      });

      await lifecycleService.runMaintenance();
      expect((await get(memory.id)).status).toBe('active');
    });

    it('uses createdAt as the reference date for a never-accessed memory', async () => {
      const memory = await createPlain('Never retrieved since creation.', { importance: 0.3 });
      await backdate(memory.id, {
        strength: 0.2,
        createdAt: new Date(Date.now() - 200 * DAY_MS),
      });
      expect((await get(memory.id)).lastAccessedAt).toBeNull();

      const result = await lifecycleService.runMaintenance();
      expect(result.archived).toBe(1);
      expect((await get(memory.id)).status).toBe('archived');
    });

    it('does not physically delete archived memories', async () => {
      const memory = await createPlain('Will be archived but must remain in the database.', {
        importance: 0.3,
      });
      await backdate(memory.id, {
        strength: 0.1,
        lastAccessedAt: new Date(Date.now() - 200 * DAY_MS),
      });

      await lifecycleService.runMaintenance();
      const row = await prisma.memory.findUnique({ where: { id: memory.id } });
      expect(row).not.toBeNull();
      expect(row?.status).toBe('ARCHIVED');
    });

    it('is idempotent: running twice in a row archives nothing new the second time', async () => {
      const memory = await createPlain('Idempotency check memory.', { importance: 0.3 });
      await backdate(memory.id, {
        strength: 0.2,
        lastAccessedAt: new Date(Date.now() - 200 * DAY_MS),
      });

      const first = await lifecycleService.runMaintenance();
      expect(first.archived).toBe(1);

      const second = await lifecycleService.runMaintenance();
      expect(second.archived).toBe(0);
      expect(second.processed).toBe(0); // already ARCHIVED, no longer in the ACTIVE pool
    });

    it('does not modify strength for memories it evaluates but does not archive', async () => {
      const memory = await createPlain('A borderline-fine memory.', { importance: 0.3 });
      await backdate(memory.id, {
        strength: 0.9,
        lastAccessedAt: new Date(Date.now() - 5 * DAY_MS),
      });

      await lifecycleService.runMaintenance();
      const after = await get(memory.id);
      expect(after.strength).toBe(0.9);
      expect(after.status).toBe('active');
    });
  });
});
