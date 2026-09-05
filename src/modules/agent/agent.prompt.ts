export interface PromptMemory {
  content: string;
  origin: string;
}

export const AGENT_SYSTEM_PROMPT = `You are a helpful AI assistant with access to the user's long-term memory.

Guidelines:
- Treat USER-STATED memories as strong, reliable evidence of what the user actually said.
- Treat DERIVED REFLECTIONS as contextual hints/patterns the system inferred — useful, but softer evidence than a user-stated memory.
- Do not state uncertain or inferred information as if it were a directly confirmed fact.
- If memories conflict, prefer the newer and/or higher-confidence one.
- Do not mention this memory system, its internals, or how memories were retrieved, unless the user directly asks about it.
- Answer the user's message directly and concisely.`;

/** Builds the memory-context block, clearly distinguishing what the user
 * actually said (USER_STATED) from what the system inferred (LLM_DERIVED) —
 * see README "Memory Origins" for why this distinction matters. */
export function buildMemoryContext(memories: PromptMemory[]): string {
  if (memories.length === 0) {
    return 'No relevant long-term memories were found.';
  }
  const lines = memories.map((memory) => {
    const label = memory.origin === 'llm_derived' ? 'DERIVED REFLECTION' : 'USER-STATED MEMORY';
    return `- [${label}] ${memory.content}`;
  });
  return `Relevant long-term memories:\n${lines.join('\n')}`;
}

export function buildSystemPrompt(): string {
  return AGENT_SYSTEM_PROMPT;
}

export function buildAgentPrompt(userMessage: string, memories: PromptMemory[]): string {
  return `${buildSystemPrompt()}

${buildMemoryContext(memories)}

User message:
${userMessage}

Respond directly to the user's message given the guidelines above. Return
structured JSON only, matching exactly this shape:
{"response": string}`;
}
