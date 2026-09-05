export interface ConsolidationSourceMemory {
  id: string;
  content: string;
}

export const CONSOLIDATION_SYSTEM_PROMPT = `You are consolidating several related memories stored by an AI agent into one clearer memory.

Rules:
- Preserve only facts that are supported by the source memories given below.
- Do not add new information, and do not invent details not present in the sources.
- Remove redundancy — if multiple memories say the same thing, state it once.
- Produce concise memory content, not a list or a summary of summaries.
- Preserve the strongest, most specific and most useful information from the sources.
- Do not attempt to resolve a genuine contradiction between the sources unless
  the text itself clearly supports one version over the other — if the sources
  truly conflict, keep the consolidated content limited to what they agree on.
- Classify the consolidated memory as one of: semantic, episodic, procedural.
- Assign importance (0-1) and confidence (0-1) for the consolidated memory.

Return structured JSON only, matching exactly this shape:
{"content":string,"memoryType":"semantic"|"episodic"|"procedural","importance":number,"confidence":number,"reason":string}`;

export function buildConsolidationPrompt(memories: ConsolidationSourceMemory[]): string {
  const sourceList = memories.map((m) => `- id: ${m.id}\n  content: ${m.content}`).join('\n');
  return `${CONSOLIDATION_SYSTEM_PROMPT}

Source memories:
${sourceList}`;
}
