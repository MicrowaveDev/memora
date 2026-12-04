import { buildSummaryPrompt, summarySchema } from '../conversation/conversation.prompt.js';
import type { LLMProvider } from '../memory-formation/llm-provider.js';
import type { MemoryFormationService } from '../memory-formation/memory-formation.service.js';
import type { MemorySearchService } from '../memories/memory-search.service.js';
import {
  buildMemoryContent,
  messageText,
  splitLeadingSystem,
} from './proxy.transform.js';
import type { ChatMessage, ProxyConfig, ProxyStore } from './proxy.types.js';

/**
 * The memory brain behind the OpenAI-compatible proxy. On a user turn it shrinks
 * older conversation into a rolling summary and injects that + recalled facts as
 * one leading system message; the forwarding, response passthrough, and streaming
 * live in the controller. Non-user turns (tool-result follow-ups) are left alone.
 */
export class ProxyService {
  constructor(
    private readonly store: ProxyStore,
    private readonly search: MemorySearchService,
    private readonly llm: LLMProvider,
    private readonly formation: MemoryFormationService,
    private readonly config: ProxyConfig,
  ) {}

  /** Returns the messages to forward upstream. Unchanged for non-user turns or
   * when no session id is given (pure passthrough). */
  async prepare(
    sessionId: string | undefined,
    messages: ChatMessage[],
    userTurn: boolean,
  ): Promise<ChatMessage[]> {
    if (!sessionId || !userTurn) return messages;

    const { system, convo } = splitLeadingSystem(messages);
    const userText = messageText(convo[convo.length - 1]?.content ?? '');

    const facts = await this.recallFacts(userText);
    const { summary, keepFrom } = await this.rollUpOlderTurns(sessionId, convo);

    const memoryContent = buildMemoryContent(facts, summary);
    const memoryMessage: ChatMessage[] = memoryContent
      ? [{ role: 'system', content: memoryContent }]
      : [];
    const recent = convo.slice(keepFrom);
    return [...system, ...memoryMessage, ...recent];
  }

  /** Persist the completed exchange as long-term memory. Fire-and-forget: the
   * caller does not await it, so a failed save never affects the response. */
  persist(userText: string, assistantText: string): void {
    if (!userText || !assistantText) return;
    void this.formation
      .extractAndSave([
        { role: 'user', content: userText },
        { role: 'assistant', content: assistantText },
      ])
      .catch((err) => console.warn('proxy memory formation failed, response unaffected:', err));
  }

  private async recallFacts(userText: string): Promise<string[]> {
    if (this.config.recallLimit <= 0 || userText.length === 0) return [];
    try {
      const result = await this.search.search({
        query: userText,
        limit: this.config.recallLimit,
        includeScores: false,
      });
      return result.memories.map((m) => m.content);
    } catch (err) {
      console.warn('proxy recall failed, answering without long-term memory:', err);
      return [];
    }
  }

  /**
   * Fold the conversation that's past the size limit into a cached rolling
   * summary, advancing only over the newly-overflowed turns. Returns the index
   * from which `convo` should be sent verbatim.
   *
   * ponytail: char count as a token proxy, and assumes an append-only history
   * per session id — if a caller edits or replaces earlier turns, summarizedCount
   * can misalign. Both are fine for ordinary chat; revisit for edited transcripts.
   */
  private async rollUpOlderTurns(
    sessionId: string,
    convo: ChatMessage[],
  ): Promise<{ summary: string; keepFrom: number }> {
    const state = await this.store.getState(sessionId);
    let summary = state.summary;
    // Clamp in case the caller sent a shorter array than last time.
    let summarizedCount = Math.min(state.summarizedCount, convo.length);

    const cutoff = Math.max(0, convo.length - this.config.keepRecentMessages);
    const totalChars = convo.reduce((sum, m) => sum + messageText(m.content).length, 0);

    if (totalChars > this.config.summaryTriggerChars && cutoff > summarizedCount) {
      const older = convo
        .slice(summarizedCount, cutoff)
        .map((m) => ({ role: m.role, content: messageText(m.content) }));
      try {
        const result = await this.llm.generateStructured(
          buildSummaryPrompt(summary, older),
          summarySchema,
        );
        summary = result.summary;
        summarizedCount = cutoff;
        await this.store.setState(sessionId, { summary, summarizedCount });
      } catch (err) {
        // On failure, forward the full history unshrunk — never drop turns we
        // haven't actually summarized.
        console.warn('proxy summarize failed, forwarding full history:', err);
        summarizedCount = 0;
      }
    }

    return { summary, keepFrom: summarizedCount };
  }
}
