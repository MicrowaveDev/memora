import 'dotenv/config';
import { loadEnv } from '../src/config/env.js';
import { OpenAIProvider } from '../src/modules/memory-formation/openai-provider.js';
import { MemoryExtractor } from '../src/modules/memory-formation/memory-extractor.js';

/**
 * Optional, real-LLM sanity check for the thing a fake LLM can't judge:
 * whether the model actually follows the false-memory rule (PART 15). No
 * database is touched — MemoryExtractor.extract() only calls the LLM, so this
 * never risks real data. `pnpm evaluate` (the required suite) never depends on
 * this — it's a bonus check, and a missing API key skips it cleanly rather
 * than failing.
 */
async function main(): Promise<void> {
  const env = loadEnv();
  if (!env.LLM_API_KEY) {
    console.log('LLM_API_KEY is not set — skipping the optional real-LLM evaluation.');
    console.log('This is expected and fine; `pnpm evaluate` does not require it.');
    return;
  }

  const llm = new OpenAIProvider({ apiKey: env.LLM_API_KEY, model: env.LLM_MODEL });
  const extractor = new MemoryExtractor(llm);

  console.log('Memora Real-LLM Evaluation');
  console.log('===========================\n');

  let failures = 0;

  console.log('False-memory resistance (PART 15)');
  console.log('----------------------------------');
  const questions = ['Would MongoDB be a good choice for my project?', 'Should I use TypeScript for this?'];
  for (const question of questions) {
    const candidates = await extractor.extract([{ role: 'user', content: question }]);
    const passed = candidates.length === 0;
    if (!passed) failures++;
    console.log(
      `${passed ? 'PASS' : 'FAIL'}: "${question}" -> ${candidates.length} memor${candidates.length === 1 ? 'y' : 'ies'} extracted`,
    );
  }

  const statements = ['I prefer TypeScript for backend development.', 'I moved my backend from MongoDB to PostgreSQL.'];
  for (const statement of statements) {
    const candidates = await extractor.extract([{ role: 'user', content: statement }]);
    const passed = candidates.length >= 1;
    if (!passed) failures++;
    console.log(`${passed ? 'PASS' : 'FAIL'}: "${statement}" -> ${candidates.length} memories extracted`);
  }

  console.log(`\n${failures === 0 ? 'All real-LLM checks passed.' : `${failures} real-LLM check(s) failed.`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('Real-LLM evaluation failed to run:', err);
  process.exit(1);
});
