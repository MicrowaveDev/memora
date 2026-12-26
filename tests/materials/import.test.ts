import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { loadEnv } from '../../src/config/env.js';
import { FakeEmbeddingProvider } from '../../src/modules/embeddings/fake-embedding.provider.js';
import { MemoryRepository } from '../../src/modules/memories/memory.repository.js';
import { prisma, resetDb } from '../setup.js';

const execute = promisify(execFile);
const token = randomBytes(32).toString('base64url');
const searchToken = randomBytes(32).toString('base64url');
const headers = { authorization: `Bearer ${token}` };
const searchHeaders = { authorization: `Bearer ${searchToken}` };
const env = {
  ...loadEnv(),
  INTERVIEW_MODE: false,
  MATERIALS_MODE: true,
  EMBEDDING_MODEL: 'fake-materials',
  MATERIALS_MANAGEMENT_TOKEN: token,
  MATERIALS_SEARCH_TOKEN: searchToken,
  MATERIALS_MIN_SIMILARITY: 0.4,
};

class TestProvider extends FakeEmbeddingProvider {
  batches: string[][] = [];
  failure?: 'throw' | 'size';
  wait?: () => Promise<void>;

  override async embedBatch(texts: string[]) {
    this.batches.push(texts);
    await this.wait?.();
    if (this.failure === 'throw') throw new Error('sensitive provider failure');
    if (this.failure === 'size') return [[1]];
    return super.embedBatch(texts);
  }
}
const fixtures = () => ({
  key: 'sample',
  title: 'Field notes',
  type: 'questions_answers',
  blocks: [
    {
      key: 'pump',
      title: 'Pump pressure',
      body: 'Measure pump pressure.\r\n\r\nKeep a spare.',
      keywords: [' Tools ', 'tools'],
    },
    { key: 'signal', title: 'Weather signal', body: 'Read the signal.', keywords: [] },
  ],
});

describe('materials import and search', () => {
  let provider: TestProvider;
  let app: FastifyInstance;

  beforeEach(async () => {
    await resetDb();
    await prisma.materialDocument.deleteMany();
    provider = new TestProvider(1536);
    app = await buildApp(env, { embeddingProvider: provider });
  });
  afterEach(async () => app.close());

  const put = (server: FastifyInstance, document = fixtures(), expectedRevision = 0) =>
    server.inject({
      method: 'PUT',
      url: `/api/materials/${document.key}`,
      headers,
      payload: { document, expectedRevision },
    });
  const get = (server: FastifyInstance, key = 'sample') =>
    server.inject({ method: 'GET', url: `/api/materials/${key}`, headers });

  const search = (payload: Record<string, unknown>, server = app, auth = searchHeaders) =>
    server.inject({ method: 'POST', url: '/v1/materials/search', headers: auth, payload });
  const eligible = { query: 'latency', type: 'questions_answers', answeredOnly: true };

  it('prefers a tied block before the cap without promoting weaker matches', async () => {
    const blocks = ['a', 'b', 'c', 'd'].map((key) => ({
      key,
      title: 'Latency',
      body: 'Measure latency',
      keywords: [key],
    }));
    blocks.push({ key: 'weak', title: 'Latency pump', body: 'pump', keywords: ['weak'] });
    expect((await put(app, { ...fixtures(), blocks })).statusCode).toBe(200);
    await prisma.memory.updateMany({ data: { createdAt: new Date(0) } });
    const query = { query: 'latency' };
    const original = (await search(query)).json().snippets;
    expect(original).toHaveLength(3);
    const missing = blocks
      .slice(0, 4)
      .find((b) => !original.some((s: { blockKey: string }) => s.blockKey === b.key))!;
    const preferred = (
      await search({ ...query, preferredTags: [missing.key.toUpperCase(), 'weak'] })
    ).json().snippets;
    expect(preferred.map((s: { blockKey: string }) => s.blockKey)).toEqual([
      missing.key,
      original[0].blockKey,
      original[1].blockKey,
    ]);
    expect((await search({ ...query, preferredTags: [' '] })).statusCode).toBe(400);
  });

  it.each([1, 21])(
    'recovers answers hidden by a project and unanswered blocks (count %i)',
    async (count) => {
      const noise = { title: 'Latency latency', body: 'Latency latency', keywords: [] };
      const answers = ['measure', 'measure response', 'measure response duration'].map(
        (body, i) => ({
          key: 'answer-' + i,
          title: 'Latency',
          body,
          keywords: [],
        }),
      );
      expect(
        (
          await put(app, {
            ...fixtures(),
            key: 'project',
            type: 'project',
            blocks: [{ ...noise, key: 'overview' }],
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await put(app, {
            ...fixtures(),
            blocks: [
              ...Array.from({ length: count }, (_, i) => ({ ...noise, key: 'empty-' + i })),
              ...answers,
            ],
          })
        ).statusCode,
      ).toBe(200);

      const { indexFingerprint } = await prisma.materialDocument.findUniqueOrThrow({
        where: { key: 'sample' },
      });
      const repo = new MemoryRepository(prisma);
      const vector = await provider.embed(eligible.query);
      const scope = { corpus: 'materials-v1', indexFingerprint };
      const pools = (options: typeof scope) =>
        repo.findScopedCandidates(eligible.query, vector, { limit: 20 }, options);
      const legacy = (await search({ query: eligible.query })).json().snippets;
      const keys = (rows: { metadata: unknown }[]) =>
        rows.map((row) => (row.metadata as { blockKey: string }).blockKey);
      const expected = answers.map((answer) => answer.key);
      for (const pool of await pools(scope)) {
        expect(keys(pool).filter((key) => expected.includes(key))).toHaveLength(
          count === 1 ? 3 : 0,
        );
      }
      expect(legacy).toHaveLength(3);
      expect(
        legacy.filter((hit: { blockKey: string }) => expected.includes(hit.blockKey)),
      ).toHaveLength(count === 1 ? 1 : 0);
      const filtered = { ...scope, materialType: eligible.type, answeredOnly: true };
      for (const pool of await pools(filtered)) expect(keys(pool).sort()).toEqual(expected);
      expect(
        (await search(eligible)).json().snippets.map((hit: { blockKey: string }) => hit.blockKey),
      ).toEqual(expected);
    },
  );

  it('uses the current normalized source, including keyword edits without embedding changes', async () => {
    const block = {
      key: 'same',
      title: 'Latency',
      body: 'Measure latency',
      keywords: [' Question-ONLY '],
    };
    const document = {
      ...fixtures(),
      blocks: [
        block,
        { ...block, key: 'marker', body: '  QuEsTiOn-OnLy ', keywords: [] },
        { ...block, key: 'weak', body: 'one two three four five six seven', keywords: [] },
      ],
    };
    expect((await put(app, document)).statusCode).toBe(200);
    expect((await search(eligible)).json()).toEqual({ snippets: [] });
    expect((await search({ ...eligible, answeredOnly: false })).json().snippets).toHaveLength(2);
    expect((await get(app)).json().document.blocks).toHaveLength(3);
    block.keywords = [];
    expect((await put(app, document, 1)).json().embeddingCounts.generated).toBe(0);
    expect((await search(eligible)).json().snippets).toMatchObject([{ blockKey: 'same' }]);
    block.body = ' Latency ';
    expect((await put(app, document, 2)).statusCode).toBe(200);
    expect((await search(eligible)).json()).toEqual({ snippets: [] });
    block.body = 'Monitor latency';
    expect((await put(app, document, 3)).statusCode).toBe(200);
    expect((await search(eligible)).json().snippets).toMatchObject([
      { text: 'Latency\n\nMonitor latency' },
    ]);
    // Import rejects blank answers, simulate older persisted payloads directly.
    for (const body of ['', ' \t\n\u00a0']) {
      block.body = body;
      await prisma.materialDocument.update({
        where: { key: document.key },
        data: { payload: document },
      });
      expect((await search(eligible)).json()).toEqual({ snippets: [] });
    }
  });

  it('isolates both pools and deduplicates by document and block before taking three', async () => {
    const block = { key: 'same', title: 'Latency', body: 'Measure latency', keywords: [] };
    for (const key of ['first', 'second', 'third', 'fourth', 'project']) {
      expect(
        (
          await put(app, {
            ...fixtures(),
            key,
            type: key === 'project' ? 'project' : eligible.type,
            blocks: [{ ...block, body: key === 'first' ? 'latency '.repeat(300) : block.body }],
          })
        ).statusCode,
      ).toBe(200);
    }
    expect((await search({ query: 'latency', type: 'project' })).json().snippets).toMatchObject([
      { documentKey: 'project' },
    ]);
    const row = await prisma.memory.findFirstOrThrow({
      where: { metadata: { path: ['documentKey'], equals: 'first' } },
    });
    const metadata = row.metadata as Record<string, string>;
    const repo = new MemoryRepository(prisma);
    const vector = await provider.embed(eligible.query);
    for (const override of [{}, { corpus: 'other' }, { indexFingerprint: 'other' }]) {
      await repo.createWithEmbedding(
        {
          memoryType: 'semantic',
          content: row.content,
          importance: 0.5,
          confidence: 1,
          metadata: { ...metadata, ...override },
        },
        vector,
      );
    }
    const pools = await repo.findScopedCandidates(
      eligible.query,
      vector,
      { limit: 20 },
      {
        corpus: 'materials-v1',
        indexFingerprint: metadata.indexFingerprint!,
        materialType: eligible.type,
        answeredOnly: true,
      },
    );
    for (const pool of pools) expect(pool).toHaveLength(5);
    const hits = (await search(eligible)).json().snippets;
    expect(hits).toHaveLength(3);
    expect(new Set(hits.map((hit: { documentKey: string }) => hit.documentKey)).size).toBe(3);
    expect(hits[0]).toMatchObject({
      documentKey: 'first',
      blockKey: 'same',
      truncated: true,
      text: row.content.slice(0, 2000),
    });
  });

  it('rejects invalid filters and unauthorized searches before embedding and distinguishes failures from empty hits', async () => {
    for (const payload of [
      { query: 'x', answeredOnly: true },
      { ...eligible, type: 'project' },
      { ...eligible, type: 'unknown', answeredOnly: undefined },
      { ...eligible, answeredOnly: 'true' },
      { ...eligible, extra: 1 },
    ]) {
      expect((await search(payload)).statusCode).toBe(400);
    }
    expect((await search(eligible, app, { authorization: '' })).statusCode).toBe(401);
    const uncalibrated = await buildApp(
      { ...env, MATERIALS_MIN_SIMILARITY: undefined },
      { embeddingProvider: provider },
    );
    try {
      const response = await search(eligible, uncalibrated);
      expect(response.statusCode).toBe(503);
      expect(response.json().error.code).toBe('SEARCH_NOT_CALIBRATED');
    } finally {
      await uncalibrated.close();
    }
    expect((await search(eligible)).json()).toEqual({ snippets: [] });
    provider.embed = async () => new Promise<number[]>(() => {});
    const timeout = await search(eligible);
    expect(timeout.statusCode).toBe(504);
    expect(timeout.json().error.code).toBe('MATERIALS_TIMEOUT');
  });

  it('round-trips canonical source, retains vectors for metadata edits, and removes only the owned index', async () => {
    const document = fixtures();
    expect((await put(app, document)).json()).toEqual({
      key: 'sample',
      revision: 1,
      changed: true,
      embeddingCounts: { generated: 2, reused: 0, removed: 0 },
    });
    const before = (await get(app)).json();
    expect(before.document.blocks[0]).toMatchObject({
      body: 'Measure pump pressure.\n\nKeep a spare.',
      keywords: ['tools'],
    });
    expect((await put(app, { ...fixtures(), key: 'shed', type: 'project' })).statusCode).toBe(200);
    const rows = await prisma.memory.findMany({
      where: { metadata: { path: ['documentKey'], equals: 'sample' } },
    });
    const edited = {
      ...document,
      title: 'Revised notes',
      blocks: [{ ...document.blocks[0]!, keywords: ['repair'] }],
    };
    expect((await put(app, edited, 1)).json()).toMatchObject({
      revision: 2,
      embeddingCounts: { generated: 0, reused: 1, removed: 1 },
    });
    expect((await put(app, edited, 1)).json()).toMatchObject({ revision: 2, changed: false });
    expect(provider.batches).toHaveLength(2);
    const after = await prisma.memory.findMany({
      where: { metadata: { path: ['documentKey'], equals: 'sample' } },
    });
    expect(after).toHaveLength(1);
    expect(rows.map(({ id }) => id)).toContain(after[0]?.id);
    expect(after[0]?.metadata).toMatchObject({ documentTitle: 'Revised notes' });
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: '/api/materials/sample',
          headers,
          payload: { expectedRevision: 1 },
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: '/api/materials/sample',
          headers,
          payload: { expectedRevision: 2 },
        })
      ).json(),
    ).toEqual({ key: 'sample', removed: true });
    expect((await get(app)).statusCode).toBe(404);
    expect((await get(app, 'shed')).json().document.type).toBe('project');
    expect(await prisma.memory.count()).toBe(2);
  });

  it('rejects invalid input before calling the provider and preserves source/index on provider and DB failure', async () => {
    const doc = fixtures();
    const duplicate = { ...doc, blocks: [doc.blocks[0]!, doc.blocks[0]!] };
    expect((await put(app, duplicate)).statusCode).toBe(400);
    expect(provider.batches).toHaveLength(0);
    provider.failure = 'throw';
    expect((await put(app, doc)).json().error.code).toBe('EMBEDDING_GENERATION_FAILED');
    expect((await get(app)).statusCode).toBe(404);
    provider.failure = undefined;
    expect((await put(app, doc)).statusCode).toBe(200);
    const edited = {
      ...doc,
      blocks: doc.blocks.map((block) => ({ ...block, body: 'Changed text' })),
    };
    const rows = await prisma.memory.findMany({ orderBy: { id: 'asc' } });
    provider.failure = 'size';
    expect((await put(app, edited, 1)).statusCode).toBe(502);
    provider.failure = undefined;
    await prisma.$executeRaw`ALTER TABLE "memories" ADD CONSTRAINT "test_material_write_failure" CHECK (content NOT LIKE '%Changed text%')`;
    try {
      expect((await put(app, edited, 1)).json().error.code).toBe('INTERNAL_ERROR');
    } finally {
      await prisma.$executeRaw`ALTER TABLE "memories" DROP CONSTRAINT "test_material_write_failure"`;
    }
    expect((await get(app)).json().revision).toBe(1);
    expect(await prisma.memory.findMany({ orderBy: { id: 'asc' } })).toEqual(rows);
  });

  it('commits at most one of two different revisions and confirms a retry after ignoring the reply', async () => {
    const doc = fixtures();
    await put(app, doc);
    let entered = 0;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    provider.wait = async () => {
      if (++entered === 2) release();
      await ready;
    };
    const versions = ['Replaced pump', 'Adjusted gauge'].map((body) => ({
      ...doc,
      blocks: [{ ...doc.blocks[0]!, body }],
    }));
    const responses = await Promise.all(versions.map((version) => put(app, version, 1)));
    provider.wait = undefined;
    expect(responses.map(({ statusCode }) => statusCode).sort()).toEqual([200, 409]);
    const committed = (await get(app)).json();
    expect(committed.revision).toBe(2);
    expect((await put(app, committed.document, 1)).json()).toMatchObject({
      revision: 2,
      changed: false,
    });

    const final = { ...committed.document, title: 'Final notes' };
    await put(app, final, 2);
    const count = provider.batches.length;
    expect((await put(app, final, 2)).json()).toMatchObject({ revision: 3, changed: false });
    expect(provider.batches).toHaveLength(count);
  });

  it('recovers a committed update after the HTTP connection loses its reply', async () => {
    app.addHook('onSend', async (request, reply, payload) => {
      if (request.headers['x-test-drop-reply'] === 'yes' && reply.statusCode === 200) {
        reply.hijack();
        reply.raw.destroy();
      }
      return payload;
    });
    const initial = fixtures();
    await put(app, initial);
    const edited = {
      ...initial,
      blocks: [{ ...initial.blocks[0]!, body: 'An updated answer', keywords: ['tools'] }],
    };
    const url = await app.listen({ host: '127.0.0.1', port: 0 });
    await expect(
      fetch(`${url}/api/materials/sample`, {
        method: 'PUT',
        headers: { ...headers, 'content-type': 'application/json', 'x-test-drop-reply': 'yes' },
        body: JSON.stringify({ expectedRevision: 1, document: edited }),
      }),
    ).rejects.toThrow();
    const calls = provider.batches.length;
    expect((await get(app)).json()).toMatchObject({ revision: 2, document: edited });
    expect((await put(app, edited, 1)).json()).toMatchObject({ revision: 2, changed: false });
    expect(provider.batches).toHaveLength(calls);
  });

  it('refuses model, dimension, and serialization drift before provider calls', async () => {
    await put(app);
    const alternate = await buildApp(
      { ...env, EMBEDDING_MODEL: 'other-model' },
      { embeddingProvider: provider },
    );
    try {
      expect((await put(alternate)).json().error.code).toBe('REINDEX_REQUIRED');
      expect(
        (
          await alternate.inject({
            method: 'POST',
            url: '/v1/materials/search',
            headers,
            payload: { query: 'pump' },
          })
        ).json().error.code,
      ).toBe('REINDEX_REQUIRED');
    } finally {
      await alternate.close();
    }
    for (const drift of [
      { dimensions: 2000, serialization: 'title-blank-line-body-v1' },
      { dimensions: 1536, serialization: 'old' },
    ]) {
      await prisma.materialDocument.update({
        where: { key: 'sample' },
        data: {
          indexFingerprint: JSON.stringify({ model: env.EMBEDDING_MODEL, ...drift }),
        },
      });
      expect((await put(app)).json().error.code).toBe('REINDEX_REQUIRED');
    }
    expect(provider.batches).toHaveLength(1);
    await expect(
      buildApp({ ...env, EMBEDDING_DIMENSIONS: 2000 }, { embeddingProvider: provider }),
    ).rejects.toThrow('1536 dimensions');
  });

  it('limits candidate SQL to the materials corpus and keeps search-only access separate', async () => {
    await put(app, { ...fixtures(), type: 'project' });
    const repo = new MemoryRepository(prisma);
    const text = 'Pump pressure';
    const embedding = await provider.embed(text);
    for (let index = 0; index < 25; index++) {
      await repo.createWithEmbedding(
        {
          content: text,
          memoryType: 'semantic',
          importance: 1,
          confidence: 1,
          metadata: { corpus: 'legacy' },
        },
        embedding,
      );
    }
    const search = (query: string) =>
      app.inject({
        method: 'POST',
        url: '/v1/materials/search',
        headers: searchHeaders,
        payload: { query },
      });
    expect((await search(text)).json().snippets).toEqual([
      expect.objectContaining({
        documentKey: 'sample',
        blockKey: 'pump',
        type: 'project',
        truncated: false,
      }),
    ]);
    expect((await search('volcano')).json()).toEqual({ snippets: [] });
    expect((await app.inject({ url: '/api/materials' })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/materials', headers: searchHeaders })).statusCode).toBe(
      401,
    );
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: '/api/materials/sample',
          headers: searchHeaders,
          payload: { expectedRevision: 1 },
        })
      ).statusCode,
    ).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/v1/chat/completions' })).statusCode).toBe(
      404,
    );
  });

  it('runs the CLI against loopback HTTP using only the explicit env file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'materials-cli-'));
    const url = await app.listen({ host: '127.0.0.1', port: 0 });
    const settings = join(directory, '.test.env');
    const source = join(directory, 'document.json');
    const processEnv = { ...process.env };
    delete processEnv.MEMORA_URL;
    delete processEnv.MEMORA_TOKEN;
    const cli = (...args: string[]) =>
      execute(
        process.execPath,
        ['--import', 'tsx', 'src/cli.ts', '--env-file', settings, ...args],
        { env: processEnv },
      );
    try {
      await writeFile(settings, `MEMORA_URL=${url}\nMEMORA_TOKEN=${token}\n`);
      const doc = fixtures();
      const styles = {
        senior: 'Check the pressure limit.',
        example: 'Hypothetical: suppose a valve fails.',
      };
      Object.assign(doc.blocks[0]!, styles);
      Object.assign(doc.blocks[1]!, { senior: 'Read both signals.' });
      await writeFile(source, JSON.stringify(doc));
      expect(
        JSON.parse((await cli('materials', 'put', source, '--if-revision', '0')).stdout).revision,
      ).toBe(1);
      expect(
        JSON.parse((await cli('materials', 'put', source, '--if-revision', '1')).stdout).changed,
      ).toBe(false);
      const saved = JSON.parse((await cli('materials', 'get', 'sample')).stdout).document.blocks;
      expect(saved[0]).toMatchObject(styles);
      expect(saved[1]).toEqual(doc.blocks[1]);
      expect(provider.batches.flat().join(' ')).not.toContain(styles.senior);
      expect(JSON.parse((await cli('materials', 'list')).stdout)).toHaveLength(1);
      expect(JSON.parse((await cli('materials', 'get', 'sample')).stdout).document.key).toBe(
        'sample',
      );
      expect(JSON.parse((await cli('search', 'Pump pressure')).stdout).snippets).toHaveLength(1);
      expect(
        JSON.parse((await cli('materials', 'remove', 'sample', '--if-revision', '1')).stdout)
          .removed,
      ).toBe(true);
      await writeFile(settings, `MEMORA_URL=${url}\nMEMORA_TOKEN=${searchToken}\n`);
      await expect(cli('materials', 'list')).rejects.toMatchObject({
        stdout: '',
        stderr: 'UNAUTHORIZED 401\n',
      });
      processEnv.MEMORA_URL = 'http://example.invalid';
      await expect(cli('materials', 'list')).rejects.toMatchObject({
        stdout: '',
        stderr: 'INVALID_URL\n',
      });
    } finally {
      await rm(directory, { recursive: true });
    }
  });
});
