import type { LLMProvider } from '../memory-formation/llm-provider.js';
import { buildReflectionPrompt } from './reflection-prompt.js';
import { reflectionLLMResultSchema, type ReflectionLLMResult } from './reflection.schema.js';
import type { ReflectionSourceMemory } from './reflection.types.js';

export class ReflectionAnalyzer {
  constructor(private readonly llm: LLMProvider) {}

  async analyze(memories: ReflectionSourceMemory[]): Promise<ReflectionLLMResult> {
    const prompt = buildReflectionPrompt(memories);
    return this.llm.generateStructured(prompt, reflectionLLMResultSchema);
  }
}
