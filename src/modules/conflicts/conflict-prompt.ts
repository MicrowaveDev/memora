import type { RelationshipCandidate } from './conflict.types.js';

export const CONFLICT_ANALYSIS_SYSTEM_PROMPT = `You are analyzing relationships between memories stored by an AI agent.

Given a new memory and a list of existing memories, for each existing memory decide:

1. Do the two memories describe the same topic?
2. If so, does the new memory clearly supersede the existing one (the user's
   current preference/fact has changed)?
3. Or does the new memory merely refine the existing one (adds detail without
   invalidating it)?
4. Or can both memories remain true at the same time (coexist)?
5. If the memories are unrelated, or you are not confident they describe the
   same topic, do not report a relationship for that memory at all.

Rules:
- Do not invent facts. Base your answer only on the text given.
- Do not infer a relationship that the text does not clearly support.
- Two memories being topically similar is NOT the same as them conflicting —
  most similar memories should be classified as "coexists" or given no
  relationship at all. Only use "supersedes" when the new memory clearly
  states a change, replacement, or update to the old information.
- A memory being merely similar to another is not evidence of a relationship;
  require an explicit textual signal (e.g. "now", "instead", "migrated",
  "changed to", "actually", more specific wording, etc.).

Classify each reported relationship as one of: supersedes, refines, coexists.

Return structured JSON only, matching exactly this shape:
{"relationships":[{"existingMemoryId":string,"relationship":"supersedes"|"refines"|"coexists","confidence":number,"reason":string}]}

Only include an entry for existing memories where you found an actual relationship.
If none of the existing memories relate to the new one, return {"relationships":[]}.`;

export function buildConflictAnalysisPrompt(
  newMemoryContent: string,
  candidates: RelationshipCandidate[],
): string {
  const candidateList = candidates
    .map((c) => `- id: ${c.id}\n  content: ${c.content}`)
    .join('\n');

  return `${CONFLICT_ANALYSIS_SYSTEM_PROMPT}

New memory:
${newMemoryContent}

Existing memories:
${candidateList}`;
}
