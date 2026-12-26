import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import type { Env } from '../../config/env.js';
import { AppError } from '../../common/errors/app-error.js';
import { readerScript, styles } from './library.assets.js';
import { viewerAuth } from './library.auth.js';
import { libraryPage, signInPage } from './library.page.js';
import { LibraryRepository } from './library.repository.js';
import { libraryQuery } from './materials.schema.js';

function html(reply: FastifyReply, page: string) {
  return reply.type('text/html; charset=utf-8').send(page);
}

const libraryRoutes: FastifyPluginAsync<{ env: Env }> = async (app, { env }) => {
  const auth = await viewerAuth(app, env);
  if (!auth) return;
  const library = new LibraryRepository(app.prisma);

  app.addHook('onRequest', async (_request, reply) => {
    reply.headers({
      'Content-Security-Policy':
        "default-src 'none'; style-src 'self'; script-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      'Referrer-Policy': 'strict-origin',
      'X-Content-Type-Options': 'nosniff',
    });
  });
  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string' },
    (_request, body, done) => {
      done(null, new URLSearchParams(body as string));
    },
  );

  app.get('/library.css', (_request, reply) => reply.type('text/css; charset=utf-8').send(styles));
  app.get('/library.js', (_request, reply) =>
    reply.type('text/javascript; charset=utf-8').send(readerScript),
  );

  app.get('/', async (request, reply) => {
    if (!auth.signedIn(request)) return html(reply, signInPage());
    const filters = libraryQuery.safeParse(request.query);
    if (!filters.success) return reply.redirect('/', 303);
    try {
      return html(reply, libraryPage(filters.data, await library.read(filters.data)));
    } catch {
      return html(reply.code(503), libraryPage(filters.data));
    }
  });

  app.post(
    '/login',
    { bodyLimit: 4096, onRequest: async (request) => auth.requireOrigin(request) },
    (request, reply) => {
      const passwords =
        request.body instanceof URLSearchParams ? request.body.getAll('password') : [];
      const password = passwords.length === 1 ? passwords[0]! : '';
      const result = auth.login(request, password.length <= 256 ? password : '');
      if (result.retryAfter) {
        return html(
          reply.code(429).header('Retry-After', result.retryAfter),
          signInPage('Too many attempts. Try again shortly.'),
        );
      }
      if (!result.accepted) return html(reply.code(401), signInPage('Incorrect password.'));
      reply.header('Memora-Search-Features', 'preferredTags');
      return reply.redirect('/', 303);
    },
  );

  app.post(
    '/logout',
    { bodyLimit: 1024, onRequest: async (request) => auth.requireOrigin(request) },
    (request, reply) => {
      request.session.delete();
      return reply.redirect('/', 303);
    },
  );

  app.get('/api/library', async (request) => {
    if (!auth.signedIn(request))
      throw new AppError(401, 'UNAUTHORIZED', 'Sign in to read the library.');
    const filters = libraryQuery.safeParse(request.query);
    if (!filters.success)
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid type, topic or page.');
    const result = await library.read(filters.data);
    return {
      items: result.items.map(({ revision: _revision, updatedAt: _updatedAt, ...item }) => item),
      keywords: result.keywords,
      untaggedCount: result.untaggedCount,
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
    };
  });
};

export default libraryRoutes;
