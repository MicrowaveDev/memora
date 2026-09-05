import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, prisma, resetDb } from '../setup.js';
import { FakeLLMProvider } from '../../src/modules/memory-formation/fake-llm-provider.js';
import { FakeEmbeddingProvider } from '../../src/modules/embeddings/fake-embedding.provider.js';
import type { EmbeddingProvider } from '../../src/modules/embeddings/embedding.provider.js';

const EMBEDDING_DIMENSIONS = 1536;
const CHAT = '/api/v1/agent/chat';

class ControllableEmbeddingProvider implements EmbeddingProvider {
  private readonly fake = new FakeEmbeddingProvider(EMBEDDING_DIMENSIONS);
  private override: ((texts: string[]) => Promise<number[][]>) | null = null;

  setOverride(fn: ((texts: string[]) => Promise<number[][]>) | null): void {
    this.override = fn;
  }

  async embed(text: string): Promise<number[]> {
    const [vector] = await this.embedBatch([text]);
    return vector as number[];
  }

  async embedBatch(texts: string[]): Promise<number[][]> {
    if (this.override) return this.override(texts);
    return this.fake.embedBatch(texts);
  }
}

/** Dispatches the shared FakeLLMProvider by prompt marker, since the agent,
 * extraction, and reflection prompts are all routed through one fake LLM. */
function dispatch(handlers: {
  agent?: (prompt: string) => unknown;
  extraction?: (prompt: string) => unknown;
}) {
  return (prompt: string) => {
    if (prompt.includes('User message:')) {
      return handlers.agent ? handlers.agent(prompt) : { response: 'Got it.' };
    }
    if (prompt.includes('Conversation:')) {
      return handlers.extraction ? handlers.extraction(prompt) : { memories: [] };
    }
    return { relationships: [] };
  };
}

describe('Demo agent (Phase 8)', () => {
  let app: FastifyInstance;
  let fakeLlm: FakeLLMProvider;
  let fakeEmbeddings: ControllableEmbeddingProvider;

  beforeAll(async () => {
    fakeLlm = new FakeLLMProvider();
    fakeEmbeddings = new ControllableEmbeddingProvider();
    app = await buildTestApp({ llmProvider: fakeLlm, embeddingProvider: fakeEmbeddings });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDb();
    fakeEmbeddings.setOverride(null);
    fakeLlm.setResponse(dispatch({}));
  });

  async function chat(body: Record<string, unknown>) {
    return app.inject({ method: 'POST', url: CHAT, payload: body });
  }

  async function seedMemory(content: string, overrides: { origin?: 'USER_STATED' | 'LLM_DERIVED' } = {}) {
    const embedding = await new FakeEmbeddingProvider(EMBEDDING_DIMENSIONS).embed(content);
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`
      INSERT INTO "memories" (id, memory_type, content, importance, confidence, metadata, embedding, origin, created_at, updated_at)
      VALUES (gen_random_uuid(), 'SEMANTIC', ${content}, 0.7, 0.9, 'null'::jsonb, ${JSON.stringify(embedding)}::vector,
        ${overrides.origin ?? 'USER_STATED'}::"MemoryOrigin", NOW(), NOW())
      RETURNING id
    `;
    return rows[0]!.id;
  }

  it('accepts a valid message and returns a response', async () => {
    fakeLlm.setResponse(dispatch({ agent: () => ({ response: 'Got it.' }) }));
    const res = await chat({ message: 'I prefer TypeScript for backend development.' });
    expect(res.statusCode).toBe(200);
    expect(res.json().response).toBe('Got it.');
  });

  it('rejects an empty message', async () => {
    const res = await chat({ message: '   ' });
    expect(res.statusCode).toBe(400);
  });

  it('recalls a relevant memory and reports it in memoriesUsed', async () => {
    await seedMemory('The user prefers TypeScript for backend development.');
    fakeLlm.setResponse(
      dispatch({ agent: () => ({ response: 'TypeScript is a great fit for your backend.' }) }),
    );

    const res = await chat({ message: 'What backend language should I use?' });
    const body = res.json();
    expect(body.memoriesUsed.length).toBeGreaterThan(0);
    expect(body.memoriesUsed[0].content).toContain('TypeScript');
  });

  it('passes retrieved memory content into the prompt sent to the LLM', async () => {
    await seedMemory('The user prefers TypeScript for backend development.');
    let capturedPrompt = '';
    fakeLlm.setResponse(
      dispatch({
        agent: (prompt) => {
          capturedPrompt = prompt;
          return { response: 'Sure.' };
        },
      }),
    );

    await chat({ message: 'What backend language should I use?' });
    expect(capturedPrompt).toContain('The user prefers TypeScript for backend development.');
    expect(capturedPrompt).toContain('What backend language should I use?');
  });

  it('caps the number of memories used at the configured recall limit, even with many candidates', async () => {
    for (let i = 0; i < 8; i++) {
      await seedMemory(`The user has backend preference number ${i}.`);
    }
    fakeLlm.setResponse(dispatch({ agent: () => ({ response: 'Noted.' }) }));

    const res = await chat({ message: 'What are the user backend preferences?' });
    expect(res.json().memoriesUsed.length).toBeLessThanOrEqual(5);
  });

  it('distinguishes USER_STATED memories from LLM_DERIVED reflections in the prompt and response', async () => {
    await seedMemory('The user prefers TypeScript for backend development.', { origin: 'USER_STATED' });
    await seedMemory('The user is focused on TypeScript-based backend development overall.', {
      origin: 'LLM_DERIVED',
    });

    let capturedPrompt = '';
    fakeLlm.setResponse(
      dispatch({
        agent: (prompt) => {
          capturedPrompt = prompt;
          return { response: 'TypeScript it is.' };
        },
      }),
    );

    const res = await chat({ message: 'What backend language does the user like?' });
    const body = res.json();

    expect(capturedPrompt).toContain('USER-STATED MEMORY');
    expect(capturedPrompt).toContain('DERIVED REFLECTION');

    const origins = body.memoriesUsed.map((m: { origin: string }) => m.origin).sort();
    expect(origins).toEqual(['llm_derived', 'user_stated']);
  });

  it('still answers when recall fails (embedding provider down)', async () => {
    await seedMemory('The user prefers TypeScript for backend development.');
    fakeEmbeddings.setOverride(() => {
      throw new Error('embedding provider is down');
    });
    fakeLlm.setResponse(dispatch({ agent: () => ({ response: 'I can still help.' }) }));

    const res = await chat({ message: 'What backend language should I use?' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.response).toBe('I can still help.');
    expect(body.memoriesUsed).toEqual([]);
  });

  it('still returns the chat response when memory extraction fails afterward', async () => {
    fakeLlm.setResponse(
      dispatch({
        agent: () => ({ response: 'Understood.' }),
        extraction: () => {
          throw new Error('extraction LLM is down');
        },
      }),
    );

    const res = await chat({ message: 'I prefer TypeScript for backend development.' });
    expect(res.statusCode).toBe(200);
    expect(res.json().response).toBe('Understood.');
  });

  it('returns a 502 when the LLM itself fails to produce a response', async () => {
    fakeLlm.setResponse(
      dispatch({
        agent: () => {
          throw new Error('LLM is down');
        },
      }),
    );

    const res = await chat({ message: 'What backend language should I use?' });
    expect(res.statusCode).toBe(502);
    expect(res.json().error.code).toBe('AGENT_RESPONSE_FAILED');
  });

  it('exposes debug info when debug: true is set', async () => {
    await seedMemory('The user prefers TypeScript for backend development.');
    fakeLlm.setResponse(dispatch({ agent: () => ({ response: 'TypeScript works well.' }) }));

    const res = await chat({ message: 'What backend language should I use?', debug: true });
    const body = res.json();
    expect(body.debug).toBeDefined();
    expect(body.debug.memoriesRetrieved).toBeGreaterThan(0);
    expect(body.debug.memoriesUsed).toBe(body.memoriesUsed.length);
    expect(body.debug.memories[0]).toHaveProperty('score');
  });

  it('omits debug info by default', async () => {
    fakeLlm.setResponse(dispatch({ agent: () => ({ response: 'Hi.' }) }));
    const res = await chat({ message: 'Hello.' });
    expect(res.json().debug).toBeUndefined();
  });

  it('demonstrates cross-session memory: a later, independent chat call recalls an earlier one', async () => {
    fakeLlm.setResponse(dispatch({ extraction: () => ({ memories: [
      { memoryType: 'semantic', content: 'The user prefers TypeScript and PostgreSQL for backend projects.', importance: 0.9, confidence: 0.95, reason: 'stated preference' },
    ] }), agent: () => ({ response: 'Understood.' }) }));

    await chat({ message: 'I prefer TypeScript and PostgreSQL for backend projects.' });

    fakeLlm.setResponse(dispatch({ agent: () => ({ response: 'Based on your preference, use TypeScript and PostgreSQL.' }) }));
    const res = await chat({ message: 'What backend stack should I use for my next project?' });

    const body = res.json();
    expect(body.memoriesUsed.some((m: { content: string }) => m.content.includes('TypeScript'))).toBe(true);
  });
});
