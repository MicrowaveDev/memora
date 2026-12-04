import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ProxyService } from './proxy.service.js';
import type { ChatRequest, ProxyConfig } from './proxy.types.js';
import {
  extractAssistantText,
  isUserTurn,
  messageText,
  parseSseContent,
  splitLeadingSystem,
} from './proxy.transform.js';

const SESSION_HEADER = 'x-memora-session-id';

/**
 * OpenAI-compatible proxy: inject memory into the request, forward to the
 * upstream provider with the caller's own Authorization header, and return the
 * provider's response verbatim (tool calls and all), saving memory on the way out.
 */
export class ProxyController {
  constructor(
    private readonly service: ProxyService,
    private readonly config: ProxyConfig,
  ) {}

  chatCompletions = async (req: FastifyRequest, reply: FastifyReply) => {
    const body = req.body as ChatRequest | undefined;
    if (!body || !Array.isArray(body.messages)) {
      return reply
        .code(400)
        .send({ error: { message: 'messages array is required', type: 'invalid_request_error' } });
    }

    const sessionId = (req.headers[SESSION_HEADER] as string | undefined) || undefined;
    const userTurn = isUserTurn(body.messages);
    const { convo } = splitLeadingSystem(body.messages);
    const userText = userTurn ? messageText(convo[convo.length - 1]?.content ?? '') : '';

    const messages = await this.service.prepare(sessionId, body.messages, userTurn);
    const forwardBody = { ...body, messages };

    const url = `${this.config.upstreamBaseUrl.replace(/\/$/, '')}/chat/completions`;
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (typeof req.headers.authorization === 'string') {
      headers.authorization = req.headers.authorization; // pass the caller's key through
    }

    let upstream: Response;
    try {
      upstream = await fetch(url, { method: 'POST', headers, body: JSON.stringify(forwardBody) });
    } catch (err) {
      req.log.error({ err }, 'proxy upstream request failed');
      return reply
        .code(502)
        .send({ error: { message: 'upstream request failed', type: 'api_error' } });
    }

    const canSave = Boolean(upstream.ok && userTurn && sessionId);

    if (body.stream && upstream.ok && upstream.body) {
      return this.relayStream(reply, upstream, canSave, userText);
    }

    const text = await upstream.text();
    reply
      .code(upstream.status)
      .header('content-type', upstream.headers.get('content-type') ?? 'application/json')
      .send(text);
    if (canSave) {
      this.service.persist(userText, extractAssistantText(text));
    }
    return reply;
  };

  /** Pipe the upstream SSE straight to the client (so streaming stays fast), while
   * buffering it to reconstruct the assistant text for the memory save at the end. */
  private async relayStream(
    reply: FastifyReply,
    upstream: Response,
    canSave: boolean,
    userText: string,
  ): Promise<void> {
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(upstream.status, {
      'content-type': upstream.headers.get('content-type') ?? 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    });

    const reader = upstream.body!.getReader();
    const decoder = new TextDecoder();
    let buffered = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        raw.write(chunk);
        buffered += chunk;
      }
    } catch (err) {
      reply.log.warn({ err }, 'proxy stream relay interrupted');
    }
    raw.end();

    if (canSave) {
      this.service.persist(userText, parseSseContent(buffered));
    }
  }
}
