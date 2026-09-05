import { AgentResponseFailedError } from '../../common/errors/app-error.js';
import type { LLMProvider } from '../memory-formation/llm-provider.js';
import type { MemoryFormationService } from '../memory-formation/memory-formation.service.js';
import type { MemorySearchResultDto } from '../memories/memory-search.service.js';
import type { MemorySearchService } from '../memories/memory-search.service.js';
import { agentResponseLLMSchema } from './agent.schema.js';
import { buildAgentPrompt } from './agent.prompt.js';
import type { AgentChatResult, AgentMemoryUsed } from './agent.types.js';

function toAgentMemoryUsed(memory: MemorySearchResultDto): AgentMemoryUsed {
  return { id: memory.id, content: memory.content, origin: memory.origin, score: memory.score };
}

export class AgentService {
  constructor(
    private readonly searchService: MemorySearchService,
    private readonly formationService: MemoryFormationService,
    private readonly llmProvider: LLMProvider,
    private readonly recallLimit: number,
  ) {}

  /**
   * The four-step flow: recall -> build prompt -> LLM -> memory formation.
   * Recall and memory-formation failures degrade gracefully (see README
   * "Agent Failure Behavior") because they're not what the caller actually
   * asked for; a failure generating the response itself is not swallowed,
   * since at that point there is nothing useful left to return.
   */
  async chat(message: string, debug: boolean): Promise<AgentChatResult> {
    const recalled = await this.recall(message);

    const prompt = buildAgentPrompt(message, recalled);
    let responseText: string;
    try {
      const result = await this.llmProvider.generateStructured(prompt, agentResponseLLMSchema);
      responseText = result.response;
    } catch {
      throw new AgentResponseFailedError();
    }

    await this.formMemories(message, responseText);

    const memoriesUsed = recalled.map(toAgentMemoryUsed);
    const chatResult: AgentChatResult = { response: responseText, memoriesUsed };
    if (debug) {
      chatResult.debug = {
        memoriesRetrieved: recalled.length,
        memoriesUsed: memoriesUsed.length,
        memories: memoriesUsed,
      };
    }
    return chatResult;
  }

  private async recall(message: string): Promise<MemorySearchResultDto[]> {
    try {
      const result = await this.searchService.search({
        query: message,
        limit: this.recallLimit,
        includeScores: false,
      });
      return result.memories;
    } catch (err) {
      console.warn('agent recall failed, answering without long-term memory:', err);
      return [];
    }
  }

  /** Reuses the existing Phase 2 extraction pipeline unchanged — this is not
   * a second memory-formation system, just calling the one that already
   * exists with this turn's exchange as its "conversation". */
  private async formMemories(userMessage: string, assistantResponse: string): Promise<void> {
    try {
      await this.formationService.extractAndSave([
        { role: 'user', content: userMessage },
        { role: 'assistant', content: assistantResponse },
      ]);
    } catch (err) {
      console.warn('agent memory formation failed, chat response is unaffected:', err);
    }
  }
}
