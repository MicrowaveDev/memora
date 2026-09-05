import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { loadEnv } from '../src/config/env.js';
import { PrismaClient } from '../src/prisma-client.js';
import { MemoryRepository } from '../src/modules/memories/memory.repository.js';
import { LifecycleService } from '../src/modules/memories/lifecycle/lifecycle.service.js';
import { lifecycleConfigFromEnv } from '../src/modules/memories/lifecycle/lifecycle.config.js';

async function main() {
  const env = loadEnv();
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL }) });
  const repo = new MemoryRepository(prisma);
  const lifecycleService = new LifecycleService(repo, lifecycleConfigFromEnv(env));

  console.log('Memory lifecycle maintenance\n');

  const result = await lifecycleService.runMaintenance();

  console.log(`Processed: ${result.processed}`);
  console.log(`Reinforced: ${result.reinforced}`);
  console.log(`Archived: ${result.archived}`);
  console.log(`Skipped: ${result.skipped}`);
  console.log('\nLifecycle maintenance complete.');

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error('Lifecycle maintenance failed:', err);
  process.exit(1);
});
