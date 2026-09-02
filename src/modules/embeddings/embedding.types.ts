import { EmbeddingDimensionMismatchError } from '../../common/errors/app-error.js';

export interface EmbeddingConfig {
  dimensions: number;
}

export function assertValidEmbedding(embedding: number[], expectedDimensions: number): void {
  const isValid =
    Array.isArray(embedding) &&
    embedding.length === expectedDimensions &&
    embedding.every((value) => Number.isFinite(value));

  if (!isValid) {
    const actual = Array.isArray(embedding) ? embedding.length : -1;
    throw new EmbeddingDimensionMismatchError(expectedDimensions, actual);
  }
}
