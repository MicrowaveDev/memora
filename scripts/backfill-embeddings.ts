import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { loadEnv } from '../src/config/env.js';
import { PrismaClient } from '../src/prisma-client.js';
import { MemoryRepository } from '../src/modules/memories/memory.repository.js';
import { OpenAIEmbeddingProvider } from '../src/modules/embeddings/openai-embedding.provider.js';
import { assertValidEmbedding } from '../src/modules/embeddings/embedding.types.js';

// ponytail: single synchronous pass over every row missing an embedding — fine at
// resume-project scale. Reach for a paginated/streaming approach if the table
// ever grows too large to list in one query.
const EMBEDDING_BATCH_SIZE = 20;

async function main() {
  const env = loadEnv();
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL }) });
  const repo = new MemoryRepository(prisma);
  const embeddingProvider = new OpenAIEmbeddingProvider({
    apiKey: env.EMBEDDING_API_KEY,
    model: env.EMBEDDING_MODEL,
  });

  const pending = await repo.findWithoutEmbedding();
  console.log(`Found ${pending.length} memories without an embedding.`);

  let succeeded = 0;
  let failed = 0;

  for (let i = 0; i < pending.length; i += EMBEDDING_BATCH_SIZE) {
    const batch = pending.slice(i, i + EMBEDDING_BATCH_SIZE);
    console.log(
      `Processing batch ${i / EMBEDDING_BATCH_SIZE + 1} (${batch.length} memories)...`,
    );

    let vectors: number[][];
    try {
      vectors = await embeddingProvider.embedBatch(batch.map((m) => m.content));
    } catch (err) {
      failed += batch.length;
      console.error(`  Batch failed, skipping ${batch.length} memories:`, (err as Error).message);
      continue;
    }

    for (let j = 0; j < batch.length; j++) {
      const memory = batch[j]!;
      const vector = vectors[j];
      try {
        assertValidEmbedding(vector as number[], env.EMBEDDING_DIMENSIONS);
        await repo.updateEmbedding(memory.id, vector as number[]);
        succeeded++;
        console.log(`  ✓ ${memory.id}`);
      } catch (err) {
        failed++;
        console.error(`  ✗ ${memory.id}:`, (err as Error).message);
      }
    }
  }

  await prisma.$disconnect();

  console.log(`Done. ${succeeded} succeeded, ${failed} failed.`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
