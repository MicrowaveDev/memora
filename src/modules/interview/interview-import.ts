import { ValidationError } from '../../common/errors/app-error.js';
import type { EmbeddingProvider } from '../embeddings/embedding.provider.js';
import { assertValidEmbedding } from '../embeddings/embedding.types.js';
import type { InterviewRepository } from './interview.repository.js';
import { parseInterviewMarkdown } from './interview-markdown.js';

export async function importInterview(markdown: string, repo: InterviewRepository,
  provider: EmbeddingProvider, model: string, signal?: AbortSignal) {
  const blocks = parseInterviewMarkdown(markdown);
  await repo.assertDedicated(model);
  const vectors = await provider.embedBatch(blocks.map((block) => block.text), signal);
  if (vectors.length !== blocks.length) throw new ValidationError('Embedding batch count does not match blocks.');
  for (const vector of vectors) assertValidEmbedding(vector, 1536);
  signal?.throwIfAborted();
  await repo.replace(blocks, vectors, model);
  return blocks.map((block) => ({ questionNumber: block.questionNumber, characters: block.text.length }));
}
