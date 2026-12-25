import { createHash } from 'node:crypto';
import type { PrismaClient } from '../../prisma-client.js';
import { InterviewCorpusError } from '../../common/errors/app-error.js';
import { MemoryRepository } from '../memories/memory.repository.js';
import { INTERVIEW_CORPUS, type InterviewBlock } from './interview-markdown.js';

/** Only this module owns replacement of imported material; no schema change. */
export class InterviewRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async assertDedicated(model: string): Promise<number> {
    const rows = await this.prisma.memory.findMany({
      where: { status: 'ACTIVE' }, select: { metadata: true },
    });
    const numbers = rows.map(({ metadata }) => {
      if (!metadata || Array.isArray(metadata) || typeof metadata !== 'object'
        || metadata.corpus !== INTERVIEW_CORPUS || metadata.embeddingModel !== model) {
        throw new InterviewCorpusError();
      }
      return metadata.questionNumber;
    });
    if (rows.length !== 0 && (rows.length !== 8 || new Set(numbers).size !== 8
      || numbers.some((n) => typeof n !== 'number' || n < 1 || n > 8 || !Number.isInteger(n)))) {
      throw new InterviewCorpusError();
    }
    return rows.length;
  }

  async replace(blocks: InterviewBlock[], vectors: number[][], model: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.memory.deleteMany({ where: { metadata: { path: ['corpus'], equals: INTERVIEW_CORPUS } } });
      const repo = new MemoryRepository(tx);
      for (const [index, block] of blocks.entries()) {
        await repo.createWithEmbedding({
          memoryType: 'semantic', content: block.text, importance: 0.5, confidence: 1,
          metadata: { corpus: INTERVIEW_CORPUS, questionNumber: block.questionNumber, embeddingModel: model,
            contentHash: createHash('sha256').update(block.text).digest('hex') },
        }, vectors[index]!);
      }
    });
  }
}
