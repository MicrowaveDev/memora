import 'dotenv/config';
import { loadEnv } from '../src/config/env.js';
import { OpenAIProvider } from '../src/modules/memory-formation/openai-provider.js';
import { MemoryExtractor } from '../src/modules/memory-formation/memory-extractor.js';
import { ReflectionAnalyzer } from '../src/modules/reflection/reflection.analyzer.js';

/**
 * Optional, real-LLM sanity check for the two things a fake LLM can't judge:
 * whether the model actually follows the false-memory rule (PART 15) and
 * whether it produces a grounded reflection (PART 16). No database is
 * touched — MemoryExtractor.extract() and ReflectionAnalyzer.analyze() only
 * call the LLM, so this never risks real data. `pnpm evaluate` (the required
 * suite) never depends on this — it's a bonus check, and a missing API key
 * skips it cleanly rather than failing.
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
  const analyzer = new ReflectionAnalyzer(llm);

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

  console.log('\nReflection grounding (PART 16)');
  console.log('--------------------------------');
  const sourceA = { id: '00000000-0000-0000-0000-000000000001', content: 'I prefer TypeScript.' };
  const sourceB = { id: '00000000-0000-0000-0000-000000000002', content: 'I use PostgreSQL.' };
  const result = await analyzer.analyze([sourceA, sourceB]);
  if (result.reflection === null) {
    console.log(`PASS (conservative): model declined to reflect — reason: "${result.reason}"`);
  } else {
    const evidenceValid = result.reflection.evidenceMemoryIds.every((id) => [sourceA.id, sourceB.id].includes(id));
    if (!evidenceValid) failures++;
    console.log(`${evidenceValid ? 'PASS' : 'FAIL'}: evidence ids ⊆ supplied memories`);
    console.log(`  content: "${result.reflection.content}"`);
  }

  console.log(`\n${failures === 0 ? 'All real-LLM checks passed.' : `${failures} real-LLM check(s) failed.`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('Real-LLM evaluation failed to run:', err);
  process.exit(1);
});
