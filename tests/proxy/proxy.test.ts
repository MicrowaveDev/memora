import { describe, expect, it } from 'vitest';
import { ProxyService } from '../../src/modules/proxy/proxy.service.js';
import {
  buildMemoryContent,
  extractAssistantText,
  isUserTurn,
  messageText,
  parseSseContent,
  splitLeadingSystem,
} from '../../src/modules/proxy/proxy.transform.js';
import type {
  ChatMessage,
  ProxyStore,
  SessionSummaryState,
} from '../../src/modules/proxy/proxy.types.js';
import { FakeLLMProvider } from '../../src/modules/memory-formation/fake-llm-provider.js';
import type { MemorySearchService } from '../../src/modules/memories/memory-search.service.js';
import type { MemoryFormationService } from '../../src/modules/memory-formation/memory-formation.service.js';

// --- pure transforms ---

describe('proxy.transform', () => {
  it('messageText reads string and multimodal content', () => {
    expect(messageText('hi')).toBe('hi');
    expect(messageText([{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }])).toBe('a b');
    expect(messageText(null)).toBe('');
  });

  it('isUserTurn is true only when the last message is a user turn', () => {
    expect(isUserTurn([{ role: 'user', content: 'x' }])).toBe(true);
    expect(isUserTurn([{ role: 'user', content: 'x' }, { role: 'tool', content: 'r' }])).toBe(false);
  });

  it('splitLeadingSystem separates the leading system prompt', () => {
    const { system, convo } = splitLeadingSystem([
      { role: 'system', content: 's' },
      { role: 'user', content: 'u' },
    ]);
    expect(system).toHaveLength(1);
    expect(convo).toHaveLength(1);
  });

  it('buildMemoryContent includes summary and facts', () => {
    const out = buildMemoryContent(['likes TS'], 'talked about Memora');
    expect(out).toContain('talked about Memora');
    expect(out).toContain('likes TS');
    expect(buildMemoryContent([], '')).toBe('');
  });

  it('extracts assistant text from a non-streaming body', () => {
    expect(extractAssistantText(JSON.stringify({ choices: [{ message: { content: 'hello' } }] }))).toBe(
      'hello',
    );
    expect(extractAssistantText('{bad json')).toBe('');
  });

  it('reconstructs assistant text from an SSE stream', () => {
    const sse =
      'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n' +
      'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n' +
      'data: [DONE]\n\n';
    expect(parseSseContent(sse)).toBe('Hello');
  });
});

// --- ProxyService.prepare (fakes, no DB / HTTP) ---

class FakeProxyStore implements ProxyStore {
  private map = new Map<string, SessionSummaryState>();
  readonly setCalls: SessionSummaryState[] = [];
  async getState(id: string): Promise<SessionSummaryState> {
    return this.map.get(id) ?? { summary: '', summarizedCount: 0 };
  }
  async setState(id: string, state: SessionSummaryState): Promise<void> {
    this.map.set(id, state);
    this.setCalls.push(state);
  }
}

function fakeSearch(facts: string[]): MemorySearchService {
  return {
    search: async () => ({ memories: facts.map((content) => ({ content })) }),
  } as unknown as MemorySearchService;
}

const noopFormation = {} as unknown as MemoryFormationService;

describe('ProxyService.prepare', () => {
  const baseConfig = {
    upstreamBaseUrl: '',
    summaryTriggerChars: 100_000,
    keepRecentMessages: 2,
    recallLimit: 5,
  };

  it('passes messages through unchanged with no session id', async () => {
    const svc = new ProxyService(new FakeProxyStore(), fakeSearch([]), new FakeLLMProvider(), noopFormation, baseConfig);
    const messages: ChatMessage[] = [{ role: 'user', content: 'hi' }];
    expect(await svc.prepare(undefined, messages, true)).toBe(messages);
  });

  it('passes through on a non-user (tool-result) turn', async () => {
    const svc = new ProxyService(new FakeProxyStore(), fakeSearch(['f']), new FakeLLMProvider(), noopFormation, baseConfig);
    const messages: ChatMessage[] = [{ role: 'user', content: 'hi' }, { role: 'tool', content: 'r' }];
    expect(await svc.prepare('s1', messages, false)).toBe(messages);
  });

  it('injects a memory system message after the developer system prompt', async () => {
    const svc = new ProxyService(new FakeProxyStore(), fakeSearch(['user likes TS']), new FakeLLMProvider(), noopFormation, baseConfig);
    const messages: ChatMessage[] = [
      { role: 'system', content: 'You are helpful.' },
      { role: 'user', content: 'what do I like?' },
    ];
    const out = await svc.prepare('s1', messages, true);

    expect(out[0]).toEqual({ role: 'system', content: 'You are helpful.' }); // dev prompt preserved, first
    expect(out[1]?.role).toBe('system');
    expect(messageText(out[1]?.content)).toContain('user likes TS'); // injected facts
    expect(out[out.length - 1]).toEqual({ role: 'user', content: 'what do I like?' }); // user msg kept
  });

  it('summarizes older turns past the limit, dropping them and keeping the recent ones', async () => {
    const store = new FakeProxyStore();
    const llm = new FakeLLMProvider();
    llm.setResponse(() => ({ summary: 'ROLLED UP' }));
    const config = { ...baseConfig, summaryTriggerChars: 40 };
    const svc = new ProxyService(store, fakeSearch([]), llm, noopFormation, config);

    const c = 'x'.repeat(20); // 5 turns * 20 chars = 100 > 40; cutoff = 5 - 2 = 3
    const messages: ChatMessage[] = [
      { role: 'user', content: c },
      { role: 'assistant', content: c },
      { role: 'user', content: c },
      { role: 'assistant', content: c },
      { role: 'user', content: c },
    ];
    const out = await svc.prepare('s1', messages, true);

    // injected summary system message + the last 2 turns only (3 older dropped)
    expect(out[0]?.role).toBe('system');
    expect(messageText(out[0]?.content)).toContain('ROLLED UP');
    expect(out).toHaveLength(3); // 1 memory message + 2 recent turns
    expect(store.setCalls.at(-1)).toEqual({ summary: 'ROLLED UP', summarizedCount: 3 });
  });
});
