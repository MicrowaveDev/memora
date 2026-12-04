import { z } from 'zod';

/** Structured output contract for the summarize call — same generateStructured
 * pattern every other LLM call in this codebase uses (no free-text path). */
export const summarySchema = z.object({
  summary: z.string().trim().min(1, 'summary must not be empty'),
});

/** Widened to role+content so both the conversation store (StoredMessage) and
 * the proxy (raw request messages) can reuse this prompt. */
export function buildSummaryPrompt(
  previousSummary: string,
  olderMessages: Array<{ role: string; content: string }>,
): string {
  const prior =
    previousSummary.trim().length > 0
      ? `Running summary so far:\n${previousSummary}`
      : 'There is no prior summary yet.';
  const transcript = olderMessages.map((m) => `${m.role.toUpperCase()}: ${m.content}`).join('\n');

  return `You maintain a rolling summary of a conversation so it can continue without
re-sending the full transcript. Update the summary to fold in the older messages below.

Keep: durable facts about the user, decisions made, tasks in progress, unresolved
questions, and anything needed to continue coherently. Drop pleasantries and
redundant chatter. Be concise and write in the third person. Do not invent details.

${prior}

Older messages to fold in:
${transcript}

Return structured JSON only, matching exactly this shape:
{"summary": string}`;
}
