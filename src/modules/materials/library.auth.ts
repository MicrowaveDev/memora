import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import secureSession from '@fastify/secure-session';
import { AppError } from '../../common/errors/app-error.js';
import type { Env } from '../../config/env.js';

declare module '@fastify/secure-session' {
  interface SessionData {
    viewer: boolean;
  }
}

export const sessionSeconds = 8 * 60 * 60;
const loginWindowMs = 60_000;
const loginLimit = 8;
const hash = (value: string) => createHash('sha256').update(value).digest();

export async function viewerAuth(app: FastifyInstance, env: Env) {
  if (!env.MATERIALS_ORIGIN && !env.MATERIALS_VIEWER_PASSWORD && !env.MATERIALS_SESSION_SECRET) {
    return undefined;
  }
  const {
    MATERIALS_ORIGIN: configured,
    MATERIALS_VIEWER_PASSWORD: password,
    MATERIALS_SESSION_SECRET: secret,
  } = env;
  const origin = configured && URL.canParse(configured) ? new URL(configured) : undefined;
  const loopback = origin && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if (
    !origin ||
    origin.origin !== configured ||
    (origin.protocol !== 'https:' &&
      !(origin.protocol === 'http:' && loopback && env.NODE_ENV !== 'production')) ||
    !password ||
    password.length < 12 ||
    password.length > 256 ||
    !secret ||
    !/^[a-fA-F0-9]{64}$/.test(secret)
  ) {
    throw new Error(
      'Set a materials origin, a viewer password (12–256 characters), and a 32-byte hex session key.',
    );
  }

  await app.register(secureSession, {
    key: Buffer.from(secret, 'hex'),
    cookieName: '__Host-memora-viewer',
    expiry: sessionSeconds,
    cookie: { path: '/', httpOnly: true, secure: true, sameSite: 'strict', maxAge: sessionSeconds },
  });
  const passwordHash = hash(password);
  let windowEnds = 0;
  let attempts = 0;
  return {
    signedIn: (request: FastifyRequest) => request.session.get('viewer') === true,
    requireOrigin(request: FastifyRequest) {
      if (request.headers.origin !== origin.origin) {
        throw new AppError(403, 'INVALID_ORIGIN', 'Use the sign-in or sign-out form on this site.');
      }
    },
    login(request: FastifyRequest, submitted: string) {
      const now = Date.now();
      if (now >= windowEnds) {
        windowEnds = now + loginWindowMs;
        attempts = 0;
      }
      if (attempts >= loginLimit) return { retryAfter: Math.ceil((windowEnds - now) / 1000) };
      if (!timingSafeEqual(passwordHash, hash(submitted))) {
        attempts++;
        return { accepted: false };
      }
      request.session.regenerate();
      request.session.set('viewer', true);
      return { accepted: true };
    },
  };
}
