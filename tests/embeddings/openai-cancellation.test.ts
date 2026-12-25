import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenAIEmbeddingProvider } from '../../src/modules/embeddings/openai-embedding.provider.js';

const provider = new OpenAIEmbeddingProvider({ apiKey: 'invented-test-key', model: 'invented-model' });
afterEach(() => vi.unstubAllGlobals());

describe('OpenAI embedding transport, no external HTTP', () => {
  it('passes cancellation to fetch and rejects an aborted request', async () => {
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal!.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
    }));
    const controller = new AbortController();
    const pending = provider.embed('invented text', controller.signal);
    controller.abort(new Error('cancelled'));
    await expect(pending).rejects.toThrow('cancelled');
  });

  it('restores response index order and rejects missing/duplicate/out-of-range indexes', async () => {
    const response = (data: unknown) => vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ data }) }));
    response([{ index: 1, embedding: [2] }, { index: 0, embedding: [1] }]);
    expect(await provider.embedBatch(['one', 'two'])).toEqual([[1], [2]]);
    for (const data of [[], [{ index: 0, embedding: [1] }],
      [{ index: 0, embedding: [1] }, { index: 0, embedding: [2] }],
      [{ index: 0, embedding: [1] }, { index: 3, embedding: [2] }]]) {
      response(data);
      await expect(provider.embedBatch(['one', 'two'])).rejects.toThrow();
    }
  });
});
