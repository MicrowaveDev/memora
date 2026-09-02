import type { ZodType } from 'zod';

export interface LLMProvider {
  generateStructured<T>(input: string, schema: ZodType<T>): Promise<T>;
}
