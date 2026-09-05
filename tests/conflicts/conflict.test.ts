import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, prisma, resetDb } from '../setup.js';
import { FakeLLMProvider } from '../../src/modules/memory-formation/fake-llm-provider.js';
import { FakeEmbeddingProvider } from '../../src/modules/embeddings/fake-embedding.provider.js';
import { MemoryRepository } from '../../src/modules/memories/memory.repository.js';
import { ConflictRepository } from '../../src/modules/conflicts/conflict.repository.js';
import { ValidationError } from '../../src/common/errors/app-error.js';

const EMBEDDING_DIMENSIONS = 1536;
const MEMORIES = '/api/v1/memories';
const EXTRACT_AND_SAVE = '/api/v1/memory/extract-and-save';

type CreatedMemory = { id: string; content: string; status: string };

function extractedMemory(content: string, overrides: Record<string, unknown> = {}) {
  return {
    memoryType: 'semantic',
    content,
    importance: 0.7,
    confidence: 0.9,
    reason: 'stated',
    ...overrides,
  };
}

describe('Conflict resolution (Phase 6)', () => {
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

  /** Creates one memory through extract-and-save (so it gets an embedding),
   * driving both the extraction call and the auto-triggered conflict-analysis
   * call through the same FakeLLMProvider — dispatched by prompt shape. */
  async function seed(content: string, conflictRelationships: unknown[] = []): Promise<CreatedMemory> {
    fakeLlm.setResponse((prompt: string) =>
      prompt.includes('New memory:')
        ? { relationships: conflictRelationships }
        : { memories: [extractedMemory(content)] },
    );
    const res = await app.inject({
      method: 'POST',
      url: EXTRACT_AND_SAVE,
      payload: { conversation: [{ role: 'user', content: 'seed conversation' }] },
    });
    return (res.json().created as CreatedMemory[])[0] as CreatedMemory;
  }

  async function createPlain(content: string): Promise<CreatedMemory> {
    const res = await app.inject({
      method: 'POST',
      url: MEMORIES,
      payload: { memoryType: 'semantic', content },
    });
    return res.json() as CreatedMemory;
  }

  async function getRelationships(memoryId: string) {
    const res = await app.inject({ method: 'GET', url: `${MEMORIES}/${memoryId}/relationships` });
    return res.json().relationships as Array<{
      memoryId: string;
      direction: string;
      type: string;
      confidence: number;
    }>;
  }

  async function getMemory(memoryId: string) {
    const res = await app.inject({ method: 'GET', url: `${MEMORIES}/${memoryId}` });
    return res.json() as CreatedMemory;
  }

  it('auto-triggers conflict analysis on creation and persists an accepted SUPERSEDES relationship', async () => {
    const paris = await seed('The user lives in Paris.');
    const berlin = await seed('The user moved to Berlin and no longer lives in Paris.', [
      { existingMemoryId: paris.id, relationship: 'supersedes', confidence: 0.9, reason: 'location changed' },
    ]);

    expect((await getMemory(paris.id)).status).toBe('superseded');
    expect((await getMemory(berlin.id)).status).toBe('active');

    const parisRels = await getRelationships(paris.id);
    expect(parisRels).toEqual([
      expect.objectContaining({ memoryId: berlin.id, direction: 'incoming', type: 'supersedes' }),
    ]);

    const berlinRels = await getRelationships(berlin.id);
    expect(berlinRels).toEqual([
      expect.objectContaining({ memoryId: paris.id, direction: 'outgoing', type: 'supersedes' }),
    ]);
  });

  it('persists a REFINES relationship without changing the target status', async () => {
    const a = await seed('The user likes coffee.');
    const b = await seed('The user likes coffee, specifically dark roast.', [
      { existingMemoryId: a.id, relationship: 'refines', confidence: 0.85, reason: 'adds detail' },
    ]);

    expect((await getMemory(a.id)).status).toBe('active');
    expect(await getRelationships(b.id)).toEqual([
      expect.objectContaining({ memoryId: a.id, type: 'refines' }),
    ]);
  });

  it('persists a COEXISTS relationship without changing the target status', async () => {
    const a = await seed('The user enjoys hiking.');
    const b = await seed('The user enjoys cycling.', [
      { existingMemoryId: a.id, relationship: 'coexists', confidence: 0.8, reason: 'unrelated activities, both true' },
    ]);

    expect((await getMemory(a.id)).status).toBe('active');
    expect(await getRelationships(b.id)).toEqual([
      expect.objectContaining({ memoryId: a.id, type: 'coexists' }),
    ]);
  });

  it('does not persist a relationship reported below the confidence threshold', async () => {
    const a = await seed('The user prefers tea.');
    const b = await seed('The user prefers coffee now.', [
      { existingMemoryId: a.id, relationship: 'supersedes', confidence: 0.5, reason: 'low confidence guess' },
    ]);

    expect(await getRelationships(b.id)).toEqual([]);
    expect((await getMemory(a.id)).status).toBe('active');
  });

  it('persists nothing when the LLM reports no relationships (unrelated memories)', async () => {
    await seed('The user lives in Tokyo.');
    const b = await seed('The user likes jazz music.', []);

    expect(await getRelationships(b.id)).toEqual([]);
  });

  it('does not prevent the new memory from being persisted when conflict analysis fails', async () => {
    await seed('The user works as a teacher.');
    fakeLlm.setResponse((prompt: string) => {
      if (prompt.includes('New memory:')) {
        throw new Error('LLM is down');
      }
      return { memories: [extractedMemory('The user now works as an engineer.')] };
    });

    const res = await app.inject({
      method: 'POST',
      url: EXTRACT_AND_SAVE,
      payload: { conversation: [{ role: 'user', content: 'seed conversation' }] },
    });

    expect(res.statusCode).toBe(200);
    const created = res.json().created as CreatedMemory[];
    expect(created).toHaveLength(1);
    expect((await getMemory(created[0]!.id)).content).toBe('The user now works as an engineer.');
  });

  describe('manual resolve-conflicts endpoint', () => {
    it('returns 404 for a memory that does not exist', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `${MEMORIES}/00000000-0000-0000-0000-000000000000/resolve-conflicts`,
      });
      expect(res.statusCode).toBe(404);
    });

    it('analyzes and persists relationships for an existing memory on demand', async () => {
      const old = await seed('The user drives a sedan.');
      // Suppress the auto-trigger at creation time so this test isolates the
      // manual endpoint; the newer memory has no accepted relationship yet.
      const newer = await seed('The user now drives an SUV.', []);

      fakeLlm.setResponse((prompt: string) =>
        prompt.includes('New memory:')
          ? {
              relationships: [
                { existingMemoryId: old.id, relationship: 'supersedes', confidence: 0.9, reason: 'vehicle changed' },
              ],
            }
          : { memories: [] },
      );

      const res = await app.inject({ method: 'POST', url: `${MEMORIES}/${newer.id}/resolve-conflicts` });
      expect(res.statusCode).toBe(200);
      expect(res.json().relationshipsCreated).toBe(1);
      expect((await getMemory(old.id)).status).toBe('superseded');
    });

    it('rejects a SUPERSEDES relationship where the source is older than the candidate (direction validation)', async () => {
      const old = await createPlain('The user lives in Paris.');
      await prisma.$executeRaw`UPDATE memories SET created_at = NOW() - INTERVAL '10 days' WHERE id = ${old.id}::uuid`;

      const newer = await seed('The user now lives in Berlin, not Paris.', []);

      fakeLlm.setResponse((prompt: string) =>
        prompt.includes('New memory:')
          ? {
              relationships: [
                { existingMemoryId: newer.id, relationship: 'supersedes', confidence: 0.95, reason: 'location changed' },
              ],
            }
          : { memories: [] },
      );

      // old.createdAt < newer.createdAt, so old cannot supersede newer.
      const res = await app.inject({ method: 'POST', url: `${MEMORIES}/${old.id}/resolve-conflicts` });
      expect(res.statusCode).toBe(200);
      expect(res.json().relationshipsCreated).toBe(0);
      expect(await getRelationships(old.id)).toEqual([]);
    });
  });

  describe('ConflictRepository (unit)', () => {
    it('rejects a self-relationship', async () => {
      const repo = new ConflictRepository(prisma);
      const m = await createPlain('A memory that should not relate to itself.');
      await expect(repo.createRelationship(m.id, m.id, 'refines', 0.9, 'n/a')).rejects.toThrow(ValidationError);
    });

    it('is idempotent for a duplicate (source, target, type) relationship', async () => {
      const repo = new ConflictRepository(prisma);
      const a = await createPlain('Memory A');
      const b = await createPlain('Memory B');

      await repo.createRelationship(a.id, b.id, 'refines', 0.9, 'first');
      await repo.createRelationship(a.id, b.id, 'refines', 0.9, 'second');

      const rows = await prisma.memoryRelationship.findMany({
        where: { sourceMemoryId: a.id, targetMemoryId: b.id },
      });
      expect(rows).toHaveLength(1);
    });

    it('defensively filters out a self-referencing entry in a batch instead of throwing', async () => {
      const repo = new ConflictRepository(prisma);
      const a = await createPlain('Memory A');

      const created = await repo.persistAcceptedRelationships(a.id, [
        { targetMemoryId: a.id, relationshipType: 'refines', confidence: 0.9, reason: 'self' },
      ]);
      expect(created).toBe(0);
    });
  });

  describe('candidate retrieval excludes non-ACTIVE memories', () => {
    it('excludes a SUPERSEDED memory from findSimilarMemories', async () => {
      const m = await seed('The user prefers dark mode in every app.');
      await prisma.memory.update({ where: { id: m.id }, data: { status: 'SUPERSEDED' } });

      const repo = new MemoryRepository(prisma);
      const embedding = await new FakeEmbeddingProvider(EMBEDDING_DIMENSIONS).embed(m.content);
      const results = await repo.findSimilarMemories(embedding, { limit: 10 });

      expect(results.map((r) => r.id)).not.toContain(m.id);
    });
  });
});
