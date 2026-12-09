import { beforeEach, describe, expect, it } from 'vitest';
import { prisma, resetDb } from '../setup.js';
import { loadEnv } from '../../src/config/env.js';
import { buildApp } from '../../src/app.js';
import { FakeEmbeddingProvider } from '../../src/modules/embeddings/fake-embedding.provider.js';
import type { EmbeddingProvider } from '../../src/modules/embeddings/embedding.provider.js';
import { InterviewRepository } from '../../src/modules/interview/interview.repository.js';
import { importInterview } from '../../src/modules/interview/interview-import.js';
import { parseInterviewMarkdown } from '../../src/modules/interview/interview-markdown.js';
import { markdown, themes } from './fixtures.js';

const provider = new FakeEmbeddingProvider(1536);
const repo = new InterviewRepository(prisma);
const model = 'invented-test-embedding';
const env = { ...loadEnv(), INTERVIEW_MODE: true, EMBEDDING_MODEL: model,
  INTERVIEW_MIN_SIMILARITY: 0.3, LOG_LEVEL: 'fatal' as const };
const ids = async () => (await prisma.memory.findMany({ orderBy: { id: 'asc' }, select: { id: true } })).map((r) => r.id);
const imported = () => importInterview(markdown, repo, provider, model);

beforeEach(resetDb);

describe('transactional interview import using real Postgres', () => {
  it('replaces eight blocks without stale duplicates and preserves unrelated archived rows', async () => {
    const foreign = await prisma.memory.create({ data: { memoryType: 'SEMANTIC', content: 'Archived unrelated record', status: 'ARCHIVED' } });
    await imported();
    await importInterview(markdown.replace('I practiced orchard', 'I investigated orchard'), repo, provider, model);
    expect(await prisma.memory.count()).toBe(9);
    expect(await prisma.memory.findUnique({ where: { id: foreign.id } })).not.toBeNull();
    const rows = await prisma.memory.findMany({ where: { status: 'ACTIVE' } });
    expect(rows).toHaveLength(8);
    expect(rows.some((r) => r.content.includes('I investigated orchard'))).toBe(true);
    expect(rows.every((r) => !JSON.stringify(r.metadata).includes('/Users/'))).toBe(true);
  });

  it('rejects mixed active content before calling a provider or deleting anything', async () => {
    await imported();
    await prisma.memory.create({ data: { memoryType: 'SEMANTIC', content: 'Unrelated active row' } });
    const before = await ids();
    let spent = false;
    const forbidden: EmbeddingProvider = { embed: provider.embed.bind(provider), embedBatch: async () => { spent = true; return []; } };
    await expect(importInterview(markdown, repo, forbidden, model)).rejects.toThrow();
    expect(spent).toBe(false);
    expect(await ids()).toEqual(before);
    await expect(buildApp(env, { embeddingProvider: provider })).rejects.toThrow();
  });

  it('preserves the prior corpus after parse, provider or vector validation failure', async () => {
    await imported();
    const before = await ids();
    const fails: EmbeddingProvider = { embed: provider.embed.bind(provider), embedBatch: async () => { throw new Error('Invented provider failure'); } };
    await expect(importInterview('invalid', repo, fails, model)).rejects.toThrow();
    await expect(importInterview(markdown, repo, fails, model)).rejects.toThrow();
    const incomplete: EmbeddingProvider = { ...fails, embedBatch: async () => [[1, 2]] };
    await expect(importInterview(markdown, repo, incomplete, model)).rejects.toThrow();
    expect(await ids()).toEqual(before);
  });

  it('rolls back deletion and early inserts if a later database insert fails', async () => {
    await imported();
    const before = await ids();
    const blocks = parseInterviewMarkdown(markdown);
    const vectors = await provider.embedBatch(blocks.map((b) => b.text));
    vectors[7] = [1]; // PG vector dimension rejection inside the transaction, after earlier inserts.
    await expect(repo.replace(blocks, vectors, model)).rejects.toThrow();
    expect(await ids()).toEqual(before);
  });
});

describe('standalone search HTTP contract', () => {
  it('finds each fixture theme and returns no-match without proxy/learning endpoints', async () => {
    await imported();
    const app = await buildApp(env, { embeddingProvider: provider });
    try {
      for (const [index, theme] of themes.entries()) {
        const reply = await app.inject({ method: 'POST', url: '/v1/interview/search', payload: { query: theme } });
        expect(reply.statusCode).toBe(200);
        expect(reply.json().snippets.map((s: { questionNumber: number }) => s.questionNumber)).toContain(index + 1);
        expect(JSON.stringify(reply.json())).not.toMatch(/embedding|metadata|invented-test/);
      }
      const none = await app.inject({ method: 'POST', url: '/v1/interview/search', payload: { query: 'xylophonic zeppelins' } });
      expect(none.json()).toEqual({ snippets: [] });
      expect((await app.inject({ method: 'POST', url: '/v1/chat/completions', payload: {} })).statusCode).toBe(404);
    } finally { await app.close(); }
  });

  it('rejects invalid input and does not fabricate a production cutoff', async () => {
    await imported();
    const app = await buildApp(env, { embeddingProvider: provider });
    try {
      for (const payload of [{ query: '' }, { query: 'x'.repeat(2001) }, { query: 'hi', limit: 3 }]) {
        expect((await app.inject({ method: 'POST', url: '/v1/interview/search', payload })).statusCode).toBe(400);
      }
      expect((await app.inject({ method: 'POST', url: '/v1/interview/search', payload: { query: 'x'.repeat(20000) } })).statusCode).toBe(413);
    } finally { await app.close(); }
    const unconfigured = await buildApp({ ...env, INTERVIEW_MIN_SIMILARITY: undefined }, { embeddingProvider: provider });
    try {
      expect((await unconfigured.inject({ method: 'POST', url: '/v1/interview/search', payload: { query: 'orchard' } })).statusCode).toBe(503);
    } finally { await unconfigured.close(); }
  });

  it('does not expose raw provider failures to the client', async () => {
    await imported();
    const failing: EmbeddingProvider = { embedBatch: provider.embedBatch.bind(provider),
      embed: async () => { throw new Error('invented private provider payload'); } };
    const app = await buildApp(env, { embeddingProvider: failing });
    try {
      const reply = await app.inject({ method: 'POST', url: '/v1/interview/search', payload: { query: 'orchard' } });
      expect(reply.statusCode).toBe(502);
      expect(reply.json().error.code).toBe('EMBEDDING_GENERATION_FAILED');
      expect(reply.body).not.toContain('private');
    } finally { await app.close(); }
  });

  it('limits excerpts to three times 2000 characters and marks truncation', async () => {
    const uniform: EmbeddingProvider = { embed: async () => [1, ...Array(1535).fill(0)],
      embedBatch: async (texts) => texts.map(() => [1, ...Array(1535).fill(0)]) };
    await importInterview(themes.map((t, i) => `### ${i + 1}. ${t}?\n${t.repeat(600)}`).join('\n\n'), repo, uniform, model);
    const app = await buildApp(env, { embeddingProvider: uniform });
    try {
      const reply = await app.inject({ method: 'POST', url: '/v1/interview/search', payload: { query: 'fixture' } });
      expect(reply.statusCode).toBe(200);
      const snippets = reply.json().snippets as Array<{ text: string; truncated: boolean }>;
      expect(snippets).toHaveLength(3);
      expect(snippets.reduce((n, s) => n + s.text.length, 0)).toBe(6000);
      expect(snippets.every((s) => s.truncated && s.text.startsWith('### '))).toBe(true);
    } finally { await app.close(); }
  });

  it('times out a stalled embedding call and aborts its signal without leaking provider text', async () => {
    await imported();
    let signal: AbortSignal | undefined;
    const stalled: EmbeddingProvider = { embedBatch: provider.embedBatch.bind(provider),
      embed: async (_query, received) => { signal = received; return new Promise(() => {}); } };
    const app = await buildApp(env, { embeddingProvider: stalled });
    try {
      const reply = await app.inject({ method: 'POST', url: '/v1/interview/search', payload: { query: 'orchard' } });
      expect(reply.statusCode).toBe(504);
      expect(reply.json().error.code).toBe('INTERVIEW_SEARCH_TIMEOUT');
      expect(signal?.aborted).toBe(true);
    } finally { await app.close(); }
  });

  it('aborts upstream work promptly when an HTTP client disconnects', async () => {
    await imported();
    let started: () => void = () => {};
    let stopped: () => void = () => {};
    const entered = new Promise<void>((resolve) => { started = resolve; });
    const aborted = new Promise<void>((resolve) => { stopped = resolve; });
    const stalled: EmbeddingProvider = { embedBatch: provider.embedBatch.bind(provider),
      embed: async (_query, signal) => {
        started();
        return new Promise((_resolve, reject) => signal!.addEventListener('abort', () => {
          stopped(); reject(signal!.reason);
        }, { once: true }));
      } };
    const app = await buildApp(env, { embeddingProvider: stalled });
    try {
      const address = await app.listen({ host: '127.0.0.1', port: 0 });
      const controller = new AbortController();
      const request = fetch(`${address}/v1/interview/search`, { method: 'POST', signal: controller.signal,
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: 'orchard' }) }).catch(() => undefined);
      await entered;
      const start = performance.now();
      controller.abort();
      await aborted;
      expect(performance.now() - start).toBeLessThan(800); // Must not merely hit the one-second server deadline.
      await request;
    } finally { await app.close(); }
  });
});
