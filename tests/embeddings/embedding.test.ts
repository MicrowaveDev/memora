import { describe, expect, it } from 'vitest';
import { FakeEmbeddingProvider } from '../../src/modules/embeddings/fake-embedding.provider.js';
import { assertValidEmbedding } from '../../src/modules/embeddings/embedding.types.js';
import { EmbeddingDimensionMismatchError } from '../../src/common/errors/app-error.js';

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) {
    dot += (a[i] as number) * (b[i] as number);
  }
  return dot;
}

describe('FakeEmbeddingProvider', () => {
  it('returns a deterministic vector for the same text', async () => {
    const provider = new FakeEmbeddingProvider(64);
    const first = await provider.embed('The user prefers TypeScript.');
    const second = await provider.embed('The user prefers TypeScript.');
    expect(first).toEqual(second);
  });

  it('returns vectors with the requested number of dimensions', async () => {
    const provider = new FakeEmbeddingProvider(64);
    const vector = await provider.embed('hello world');
    expect(vector).toHaveLength(64);
  });

  it('embedBatch preserves order and matches embed()', async () => {
    const provider = new FakeEmbeddingProvider(32);
    const [a, b] = await provider.embedBatch(['first text', 'second text']);
    expect(a).toEqual(await provider.embed('first text'));
    expect(b).toEqual(await provider.embed('second text'));
  });

  it('gives texts that share vocabulary higher similarity than unrelated texts', async () => {
    const provider = new FakeEmbeddingProvider(256);
    const backend = await provider.embed('The user prefers TypeScript for backend development.');
    const backendQuery = await provider.embed('What language does the user like for backend work?');
    const unrelated = await provider.embed('The user enjoys hiking on weekends.');

    const relatedSimilarity = cosineSimilarity(backend, backendQuery);
    const unrelatedSimilarity = cosineSimilarity(backend, unrelated);

    expect(relatedSimilarity).toBeGreaterThan(unrelatedSimilarity);
  });
});

describe('assertValidEmbedding', () => {
  it('accepts a vector matching the expected dimension', () => {
    expect(() => assertValidEmbedding([0.1, 0.2, 0.3], 3)).not.toThrow();
  });

  it('rejects a vector with the wrong length', () => {
    expect(() => assertValidEmbedding([0.1, 0.2], 3)).toThrow(EmbeddingDimensionMismatchError);
  });

  it('rejects a vector containing non-finite values', () => {
    expect(() => assertValidEmbedding([0.1, NaN, 0.3], 3)).toThrow(EmbeddingDimensionMismatchError);
    expect(() => assertValidEmbedding([0.1, Infinity, 0.3], 3)).toThrow(
      EmbeddingDimensionMismatchError,
    );
  });
});
