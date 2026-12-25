import type { MemorySearchService } from '../memories/memory-search.service.js';

/** Ranking stays in Memora; a separately calibrated semantic cutoff permits no-match. */
export async function searchInterview(service: MemorySearchService, query: string,
  cutoff: number, signal: AbortSignal) {
  const result = await service.search({ query, limit: 8, includeScores: false }, signal);
  signal.throwIfAborted();
  return { snippets: result.memories.filter((memory) => memory.similarity >= cutoff).slice(0, 3).map((memory) => ({
    questionNumber: (memory.metadata as { questionNumber: number }).questionNumber,
    text: memory.content.slice(0, 2000), truncated: memory.content.length > 2000,
  })) };
}
