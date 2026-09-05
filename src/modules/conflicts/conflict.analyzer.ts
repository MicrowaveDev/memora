import type { LLMProvider } from '../memory-formation/llm-provider.js';
import { buildConflictAnalysisPrompt } from './conflict-prompt.js';
import { conflictAnalysisResultSchema, type ConflictAnalysisResult } from './conflict.schema.js';
import type { RelationshipCandidate } from './conflict.types.js';

export class ConflictAnalyzer {
  constructor(private readonly llm: LLMProvider) {}

  async analyze(
    newMemoryContent: string,
    candidates: RelationshipCandidate[],
  ): Promise<ConflictAnalysisResult> {
    if (candidates.length === 0) {
      return { relationships: [] };
    }
    const prompt = buildConflictAnalysisPrompt(newMemoryContent, candidates);
    return this.llm.generateStructured(prompt, conflictAnalysisResultSchema);
  }
}
