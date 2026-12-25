import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { loadEnv } from '../../src/config/env.js';
import { FakeEmbeddingProvider } from '../../src/modules/embeddings/fake-embedding.provider.js';
import { LibraryRepository } from '../../src/modules/materials/library.repository.js';
import { sessionSeconds } from '../../src/modules/materials/library.auth.js';
import { prisma, resetDb } from '../setup.js';

const management = randomBytes(32).toString('base64url');
const search = randomBytes(32).toString('base64url');
const password = 'invented example password';
const origin = 'https://library.example.invalid';
const env = {
  ...loadEnv(),
  INTERVIEW_MODE: false,
  MATERIALS_MODE: true,
  MATERIALS_MANAGEMENT_TOKEN: management,
  MATERIALS_SEARCH_TOKEN: search,
  MATERIALS_ORIGIN: origin,
  MATERIALS_VIEWER_PASSWORD: password,
  MATERIALS_SESSION_SECRET: randomBytes(32).toString('hex'),
  MATERIALS_MIN_SIMILARITY: 0.4,
};

describe('materials reader', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    await resetDb();
    await prisma.materialDocument.deleteMany();
    app = await buildApp(env, { embeddingProvider: new FakeEmbeddingProvider(1536) });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await app.close();
  });

  const login = (value = password, requestOrigin = origin) =>
    app.inject({
      method: 'POST',
      url: '/login',
      headers: { origin: requestOrigin, 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ password: value }).toString(),
    });
  async function signIn() {
    const response = await login();
    expect(response.statusCode).toBe(303);
    return String(response.headers['set-cookie']).split(';', 1)[0]!;
  }
  const get = (url: string, cookie: string) => app.inject({ url, headers: { cookie } });
  const put = (key: string, type: string, blocks: object[], title = 'Example notebook') =>
    app.inject({
      method: 'PUT',
      url: `/api/materials/${key}`,
      headers: { authorization: `Bearer ${management}` },
      payload: { expectedRevision: 0, document: { key, title, type, blocks } },
    });
  const block = (key: string, keywords: string[], title = key, body = 'An invented result.') => ({
    key,
    title,
    body,
    keywords,
  });

  it('enforces same-origin sessions, expiry, logout and bearer boundaries', async () => {
    expect((await app.inject({ url: '/' })).body).toContain('Library password');
    expect((await app.inject({ url: '/api/library' })).statusCode).toBe(401);
    for (const token of [management, search]) {
      expect(
        (await app.inject({ url: '/api/library', headers: { authorization: `Bearer ${token}` } }))
          .statusCode,
      ).toBe(401);
    }
    expect((await login(password, 'https://another.example.invalid')).statusCode).toBe(403);
    const loggedIn = await login();
    expect(loggedIn.headers['memora-search-features']).toBe('preferredTags');
    expect(loggedIn.statusCode).toBe(303);
    const raw = String(loggedIn.headers['set-cookie']);
    expect(raw).toContain('__Host-memora-viewer=');
    for (const attribute of [
      'Path=/',
      'HttpOnly',
      'Secure',
      'SameSite=Strict',
      `Max-Age=${sessionSeconds}`,
    ]) {
      expect(raw).toContain(attribute);
    }

    const cookie = raw.split(';', 1)[0]!;
    expect((await get('/api/library', cookie)).statusCode).toBe(200);
    expect((await get('/api/materials', cookie)).statusCode).toBe(401);
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: '/api/materials/other',
          headers: { cookie },
          payload: {},
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/materials/search',
          headers: { cookie },
          payload: { query: 'example' },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (await app.inject({ method: 'POST', url: '/logout', headers: { cookie } })).statusCode,
    ).toBe(403);
    const logout = await app.inject({
      method: 'POST',
      url: '/logout',
      headers: { cookie, origin },
    });
    expect(logout.statusCode).toBe(303);
    expect(String(logout.headers['set-cookie'])).toMatch(/(?:Max-Age=0|Expires=Thu, 01 Jan 1970)/);
    expect((await get('/', '')).body).toContain('Library password');

    const expiredAt = Date.now() + (sessionSeconds + 60) * 1000;
    vi.spyOn(Date, 'now').mockReturnValue(expiredAt);
    expect((await get('/api/library', cookie)).statusCode).toBe(401);
  });

  it('rate limits invalid password submissions and recovers after the window', async () => {
    for (let attempt = 0; attempt < 8; attempt++)
      expect((await login('wrong')).statusCode).toBe(401);
    const limited = await login();
    expect(limited.statusCode).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61000);
    expect((await login()).statusCode).toBe(303);
  });

  it('filters whole blocks across both document types before paginating and counts by type', async () => {
    const cookie = await signIn();
    const questions = Array.from({ length: 51 }, (_unused, index) =>
      block(`qa-${index}`, index === 1 ? [] : ['tools', 'recovery']),
    );
    Object.assign(questions[0]!, { senior: 'Details', example: 'Hypothetical case' });
    expect((await put('questions', 'questions_answers', questions)).statusCode).toBe(200);
    expect(
      (
        await put('project', 'project', [
          block('blueprint', ['Tools']),
          block('notes', []),
          block('summary', ['Design']),
        ])
      ).statusCode,
    ).toBe(200);
    const first = (await get('/api/library?keyword=tools', cookie)).json();
    expect(Object.keys(first).sort()).toEqual([
      'items',
      'keywords',
      'page',
      'pageSize',
      'total',
      'untaggedCount',
    ]);
    expect(first.items[1]).toMatchObject({ senior: 'Details', example: 'Hypothetical case' });
    expect(first.total).toBe(51);
    expect(first.items).toHaveLength(50);
    expect(first.items[0]).toEqual({
      documentKey: 'project',
      documentTitle: 'Example notebook',
      type: 'project',
      blockKey: 'blueprint',
      title: 'blueprint',
      body: 'An invented result.',
      keywords: ['tools'],
    });
    expect(
      first.items.every((item: { keywords: string[] }) => item.keywords.includes('tools')),
    ).toBe(true);
    expect(
      (await get('/api/library?keyword=tools&page=2', cookie))
        .json()
        .items.map((item: { blockKey: string }) => item.blockKey),
    ).toEqual(['qa-50']);
    const onlyProjects = (await get('/api/library?type=project&untagged=true', cookie)).json();
    expect(onlyProjects.items.map((item: { blockKey: string }) => item.blockKey)).toEqual([
      'notes',
    ]);
    expect(onlyProjects.keywords).toEqual([
      { keyword: 'design', count: 1 },
      { keyword: 'tools', count: 1 },
    ]);
    expect(onlyProjects.untaggedCount).toBe(1);
    const combined = (
      await get('/api/library?keywords=tools&keywords=design&untagged=true', cookie)
    ).json();
    expect(combined.total).toBe(54);
    expect(combined.items).toHaveLength(50);
    expect(combined.items.slice(0, 3).map((item: { blockKey: string }) => item.blockKey)).toEqual([
      'blueprint',
      'notes',
      'summary',
    ]);
    const overlap = (
      await get('/api/library?keywords=tools&keywords=recovery&keywords=Tools', cookie)
    ).json();
    expect(overlap.total).toBe(51);
    const reader = await get('/?keywords=tools&keywords=design&untagged=true', cookie);
    expect(reader.body).toContain('type="checkbox" name="keywords" value="tools" checked');
    expect(reader.body).toContain('type="checkbox" name="keywords" value="design" checked');
    expect(reader.body).toContain('type="checkbox" name="untagged" value="true" checked');
    expect(reader.body).toContain(
      'href="/?keywords=tools&amp;keywords=design&amp;untagged=true&amp;page=2"',
    );
    expect(reader.body).not.toContain('<h1>All materials</h1>');
    expect(reader.body).not.toContain('aria-label="Document type"');
    for (const query of ['page=0', 'keyword=tools&untagged=true', 'type=other', 'keyword=']) {
      expect((await get(`/api/library?${query}`, cookie)).statusCode).toBe(400);
    }
  });

  it('renders English follow-ups as secondary material and preserves the source', async () => {
    const cookie = await signIn();
    const body = [
      'The main response goes here.',
      '**Follow-up:** An additional English paragraph.',
      '#### What did you learn?',
      'The separate follow-up answer.',
    ].join('\n\n');
    expect(
      (
        await put('draft', 'questions_answers', [
          block('draft', [], 'What happened?', body),
          block('ru-answer', [], 'Как это устроено?', 'Ответ на русском языке должен остаться.'),
        ])
      ).statusCode,
    ).toBe(200);

    const response = await get('/', cookie);
    expect(response.body).toContain('<p>The main response goes here.</p>');
    expect(response.body).toContain(
      '<div class="answer-supplement"><p><strong>Follow-up:</strong>',
    );
    expect(response.body).toContain('<h4>What did you learn?</h4>');
    expect(response.body).toContain('The separate follow-up answer.');
    expect(response.body).toContain('Ответ на русском языке должен остаться.');
    const api = await get('/api/library', cookie);
    expect(api.json().items[0].body).toBe(body);
  });

  it('escapes metadata, strips active markup/image loading and preserves selections through read errors', async () => {
    const cookie = await signIn();
    expect((await get('/', cookie)).body).toContain('The library is empty');
    expect(
      (
        await put(
          'project',
          'project',
          [
            block(
              'overview',
              ['<tag>'],
              '<script>title</script>',
              '<iframe src="https://example.invalid"></iframe>\n\n**Example**\n\n[allowed](https://example.invalid) [blocked](javascript:alert(1)) ![image](https://example.invalid/img)',
            ),
          ],
          '<document>',
        )
      ).statusCode,
    ).toBe(200);
    const result = await get('/?keyword=%3Ctag%3E', cookie);
    expect(result.body).toContain('&lt;document&gt;');
    expect(result.body).toContain('&lt;script&gt;title');
    expect(result.body).toContain('&lt;tag&gt;');
    expect(result.body).toContain('<strong>Example</strong>');
    expect(result.body).toContain('href="https://example.invalid"');
    expect(result.body).not.toMatch(/<iframe|<img|href="javascript:/);
    expect(result.headers['content-security-policy']).toContain("default-src 'none'");
    expect(result.headers['cache-control']).toBe('no-store');
    const empty = await get('/?type=project&keyword=absent', cookie);
    expect(empty.body).toContain('No matching blocks');
    expect(empty.body).toContain('Clear filters');

    vi.spyOn(LibraryRepository.prototype, 'read').mockRejectedValueOnce(
      new Error('sensitive connection details'),
    );
    const error = await get('/?type=project&keyword=tools', cookie);
    expect(error.statusCode).toBe(503);
    expect(error.body).toContain('href="/?type=project&amp;keyword=tools">Retry');
    expect(error.body).not.toContain('sensitive connection details');
  });
});
