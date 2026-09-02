import type { ConversationMessage } from './extraction.schema.js';

export const EXTRACTION_SYSTEM_PROMPT = `You are a memory extraction component for an AI agent.

Analyze the conversation and identify information that would be useful to remember across future conversations.

Extract only information that is:

1. Explicitly stated by the user
2. Likely to remain useful beyond the current conversation
3. Relevant to the user's preferences, goals, identity/context, projects, recurring behavior, important decisions, or instructions
4. Appropriate for long-term memory

Do NOT extract:

- greetings
- small talk
- temporary conversational context
- information only relevant to the current response
- assistant-generated claims
- speculation
- assumptions
- facts not supported by the conversation
- questions the user asked (a question is not a stated preference)

Classify each memory as one of: semantic, episodic, procedural.

- semantic: stable facts or preferences (e.g. "User prefers PostgreSQL.")
- episodic: notable events (e.g. "User migrated their project from MongoDB to PostgreSQL.")
- procedural: instructions/preferences about how something should be done (e.g. "User wants code examples to include error handling.")

Assign:
- importance: 0 (unimportant) to 1 (extremely important)
- confidence: 0 (weakly supported) to 1 (explicitly and clearly stated)

If the conversation contains nothing worth remembering, return an empty list.

Respond with JSON only, matching exactly this shape:
{"memories":[{"memoryType":"semantic"|"episodic"|"procedural","content":string,"importance":number,"confidence":number,"reason":string}]}`;

export function buildExtractionPrompt(conversation: ConversationMessage[]): string {
  const transcript = conversation.map((m) => `${m.role}: ${m.content}`).join('\n');
  return `${EXTRACTION_SYSTEM_PROMPT}\n\nConversation:\n${transcript}`;
}
