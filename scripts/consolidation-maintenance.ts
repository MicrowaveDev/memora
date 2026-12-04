import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { loadEnv } from '../src/config/env.js';
import { PrismaClient } from '../src/prisma-client.js';
import { MemoryRepository } from '../src/modules/memories/memory.repository.js';
import { ConsolidationRepository } from '../src/modules/consolidation/consolidation.repository.js';
import { ConsolidationService } from '../src/modules/consolidation/consolidation.service.js';
import { consolidationConfigFromEnv } from '../src/modules/consolidation/consolidation.config.js';
import { OpenAIProvider } from '../src/modules/memory-formation/openai-provider.js';
import { OpenAIEmbeddingProvider } from '../src/modules/embeddings/openai-embedding.provider.js';

async function main() {
  const env = loadEnv();
  const config = consolidationConfigFromEnv(env);

  if (!config.enabled) {
    console.log(
      'Consolidation is disabled. Set MEMORY_CONSOLIDATION_ENABLED=true to enable it. Nothing to do.',
    );
    return;
  }

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL }) });
  const service = new ConsolidationService(
    new MemoryRepository(prisma),
    new ConsolidationRepository(prisma),
    new OpenAIProvider({ apiKey: env.LLM_API_KEY, model: env.LLM_MODEL }),
    new OpenAIEmbeddingProvider({ apiKey: env.EMBEDDING_API_KEY, model: env.EMBEDDING_MODEL }),
    env.EMBEDDING_DIMENSIONS,
  );

  console.log('Memory consolidation maintenance\n');
  console.log(
    `threshold=${config.similarityThreshold} maxGroupSize=${config.maxGroupSize} maxGroups=${config.maxGroups}\n`,
  );

  const result = await service.consolidateSimilar({
    similarityThreshold: config.similarityThreshold,
    maxGroupSize: config.maxGroupSize,
    maxGroups: config.maxGroups,
    scanLimit: config.scanLimit,
  });

  console.log(`Groups consolidated: ${result.groupsConsolidated}`);
  console.log(`Memories merged:     ${result.memoriesMerged}`);
  console.log('\nConsolidation maintenance complete.');

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error('Consolidation maintenance failed:', err);
  process.exit(1);
});
