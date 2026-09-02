import type { ZodType } from 'zod';
import type { LLMProvider } from '../../src/modules/memory-formation/llm-provider.js';

export type FakeResponder = (input: string) => unknown;

export class FakeLLMProvider implements LLMProvider {
  constructor(private respond: FakeResponder = () => ({ memories: [] })) {}

  setResponse(respond: FakeResponder): void {
    this.respond = respond;
  }

  async generateStructured<T>(input: string, schema: ZodType<T>): Promise<T> {
    return schema.parse(this.respond(input));
  }
}
