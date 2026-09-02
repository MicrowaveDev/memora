import { buildExtractionPrompt } from './extraction-prompt.js';
import { extractionResultSchema, type ConversationMessage, type ExtractedMemory } from './extraction.schema.js';
import type { LLMProvider } from './llm-provider.js';

export class MemoryExtractor {
  constructor(private readonly llm: LLMProvider) {}

  async extract(conversation: ConversationMessage[]): Promise<ExtractedMemory[]> {
    const prompt = buildExtractionPrompt(conversation);
    const result = await this.llm.generateStructured(prompt, extractionResultSchema);
    return result.memories;
  }
}
