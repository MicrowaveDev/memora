import type { ZodType } from 'zod';
import type { LLMProvider } from './llm-provider.js';

export type FakeResponder = (input: string) => unknown;

/** Deterministic, network-free stand-in for a real LLM — mirrors
 * FakeEmbeddingProvider (../embeddings/fake-embedding.provider.ts) in living
 * in src/, not tests/, since both tests and the evaluation suite need it. */
export class FakeLLMProvider implements LLMProvider {
  constructor(private respond: FakeResponder = () => ({ memories: [] })) {}

  setResponse(respond: FakeResponder): void {
    this.respond = respond;
  }

  async generateStructured<T>(input: string, schema: ZodType<T>): Promise<T> {
    return schema.parse(this.respond(input));
  }
}
