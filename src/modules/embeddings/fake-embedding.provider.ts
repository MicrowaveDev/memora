import type { EmbeddingProvider } from './embedding.provider.js';

/**
 * Deterministic, network-free stand-in for a real embedding model.
 *
 * Uses the classic "hashing trick": each word hashes into one of `dimensions`
 * buckets, so texts sharing vocabulary end up with overlapping non-zero
 * dimensions and therefore non-trivial cosine similarity — enough for tests
 * to meaningfully assert that a topically related memory ranks above an
 * unrelated one, without calling a real model.
 */
export class FakeEmbeddingProvider implements EmbeddingProvider {
  constructor(private readonly dimensions: number) {}

  async embed(text: string): Promise<number[]> {
    return hashEmbed(text, this.dimensions);
  }

  async embedBatch(texts: string[]): Promise<number[][]> {
    return Promise.all(texts.map((text) => this.embed(text)));
  }
}

function hashEmbed(text: string, dimensions: number): number[] {
  const vector = new Array(dimensions).fill(0) as number[];
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];

  for (const word of words) {
    const bucket = hashWord(word) % dimensions;
    vector[bucket] = (vector[bucket] ?? 0) + 1;
  }

  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1;
  return vector.map((value) => value / norm);
}

function hashWord(word: string): number {
  let hash = 0;
  for (let i = 0; i < word.length; i++) {
    hash = (Math.imul(hash, 31) + word.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}
