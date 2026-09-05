export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export class NotFoundError extends AppError {
  constructor(code: string, message: string) {
    super(404, code, message);
  }
}

export class ValidationError extends AppError {
  constructor(message: string, public readonly details?: unknown) {
    super(400, 'VALIDATION_ERROR', message);
  }
}

export class MemoryExtractionError extends AppError {
  constructor() {
    super(502, 'MEMORY_EXTRACTION_FAILED', 'Unable to extract memories from the conversation.');
  }
}

export class EmbeddingGenerationError extends AppError {
  constructor() {
    super(502, 'EMBEDDING_GENERATION_FAILED', 'Unable to generate an embedding for this text.');
  }
}

export class EmbeddingDimensionMismatchError extends AppError {
  constructor(expected: number, actual: number) {
    super(
      502,
      'EMBEDDING_DIMENSION_MISMATCH',
      `Expected an embedding with ${expected} dimensions but received ${actual}.`,
    );
  }
}

export class VectorSearchError extends AppError {
  constructor() {
    super(500, 'VECTOR_SEARCH_FAILED', 'Unable to complete the similarity search.');
  }
}

export class ConflictAnalysisError extends AppError {
  constructor() {
    super(502, 'CONFLICT_ANALYSIS_FAILED', 'Unable to analyze memory relationships.');
  }
}

export class ConsolidationFailedError extends AppError {
  constructor(message = 'Unable to consolidate the selected memories.') {
    super(502, 'CONSOLIDATION_FAILED', message);
  }
}
