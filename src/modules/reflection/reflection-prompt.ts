import type { ReflectionSourceMemory } from './reflection.types.js';

export const REFLECTION_SYSTEM_PROMPT = `You are analyzing stored memories for an AI memory system.

Your task is to identify a concise higher-level pattern supported by the supplied memories.

Rules:
1. Use only information supported by the provided memories.
2. Do not invent facts.
3. Do not infer sensitive personal attributes.
4. Do not claim expertise, personality, intent, emotion, or identity unless directly supported.
5. Do not convert speculation into fact.
6. If the memories do not support a meaningful pattern, return no reflection.
7. Every major claim must be supported by one or more evidence memories.
8. Return valid JSON only.
9. Include evidence memory IDs.
10. Keep the reflection concise and useful for future AI interactions.

Return structured JSON only, matching exactly this shape:
{"reflection":{"content":string,"importance":number,"confidence":number,"reason":string,"evidenceMemoryIds":string[]}}

evidenceMemoryIds must only contain ids from the memories given below — never invent an id.

If no meaningful pattern is supported, return exactly:
{"reflection":null,"reason":string}`;

export function buildReflectionPrompt(memories: ReflectionSourceMemory[]): string {
  const memoryList = memories.map((m) => `- id: ${m.id}\n  content: ${m.content}`).join('\n');
  return `${REFLECTION_SYSTEM_PROMPT}

Memories:
${memoryList}`;
}
