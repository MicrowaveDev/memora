/** Minimal view of the OpenAI chat-completions shapes we touch. Unknown fields
 * (tools, temperature, response_format, …) are preserved and forwarded verbatim
 * via the index signatures — the proxy must never strip what it doesn't read. */
export interface ContentPart {
  type: string;
  text?: string;
  [key: string]: unknown;
}

export interface ChatMessage {
  role: string;
  content?: string | ContentPart[] | null;
  [key: string]: unknown;
}

export interface ChatRequest {
  model?: string;
  messages: ChatMessage[];
  stream?: boolean;
  [key: string]: unknown;
}

export interface ProxyConfig {
  /** Upstream OpenAI-compatible base URL, e.g. https://api.openai.com/v1 */
  upstreamBaseUrl: string;
  /** Summarize older turns once the conversation passes this many characters. */
  summaryTriggerChars: number;
  /** Always keep this many most-recent turns verbatim. */
  keepRecentMessages: number;
  /** How many long-term memories to inject per turn (0 disables fact injection). */
  recallLimit: number;
}

export interface SessionSummaryState {
  summary: string;
  summarizedCount: number;
}

/** Per-session summary state. ponytail: shares the chat_sessions row with the
 * SDK/embedded ConversationService path; one session id should use one path,
 * not both, or their summaries collide. */
export interface ProxyStore {
  getState(sessionId: string): Promise<SessionSummaryState>;
  setState(sessionId: string, state: SessionSummaryState): Promise<void>;
}
