import type { ChatMessage, ContentPart } from './proxy.types.js';

/** Plain text of a message's content (string, or the text parts of multimodal). */
export function messageText(content: ChatMessage['content']): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((p: ContentPart) => (typeof p.text === 'string' ? p.text : ''))
      .join(' ')
      .trim();
  }
  return '';
}

/** True when the final message is a user turn — vs a tool-result follow-up in a
 * tool-calling loop. We only inject memory and save on user turns. */
export function isUserTurn(messages: ChatMessage[]): boolean {
  return messages[messages.length - 1]?.role === 'user';
}

/** Split the developer's leading system prompt(s) from the conversation turns,
 * so injected memory goes after their system prompt, never folds it away. */
export function splitLeadingSystem(messages: ChatMessage[]): {
  system: ChatMessage[];
  convo: ChatMessage[];
} {
  let i = 0;
  while (i < messages.length && messages[i]?.role === 'system') i++;
  return { system: messages.slice(0, i), convo: messages.slice(i) };
}

/** The injected memory system message: rolling summary + recalled facts. */
export function buildMemoryContent(facts: string[], summary: string): string {
  const parts: string[] = [];
  if (summary.trim().length > 0) parts.push(`Conversation summary so far:\n${summary}`);
  if (facts.length > 0) {
    parts.push(`Relevant long-term memory:\n${facts.map((f) => `- ${f}`).join('\n')}`);
  }
  return parts.join('\n\n');
}

/** Assistant text from a non-streaming completion ('' if it was only a tool call). */
export function extractAssistantText(jsonText: string): string {
  try {
    const data = JSON.parse(jsonText) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    return typeof content === 'string' ? content : '';
  } catch {
    return '';
  }
}

/** Assistant text accumulated from a full streamed (SSE) completion body. */
export function parseSseContent(sse: string): string {
  let out = '';
  for (const line of sse.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (payload === '' || payload === '[DONE]') continue;
    try {
      const data = JSON.parse(payload) as {
        choices?: Array<{ delta?: { content?: string | null } }>;
      };
      const piece = data.choices?.[0]?.delta?.content;
      if (typeof piece === 'string') out += piece;
    } catch {
      // ignore an incomplete/non-JSON data line
    }
  }
  return out;
}
