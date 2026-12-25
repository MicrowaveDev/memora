import 'dotenv/config';
import { parseArgs } from 'node:util';
import { open } from 'node:fs/promises';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/prisma-client.js';
import { loadEnv } from '../src/config/env.js';
import { AppError, ValidationError } from '../src/common/errors/app-error.js';
import { OpenAIEmbeddingProvider } from '../src/modules/embeddings/openai-embedding.provider.js';
import { INTERVIEW_FILE_BYTES, parseInterviewMarkdown } from '../src/modules/interview/interview-markdown.js';
import { InterviewRepository } from '../src/modules/interview/interview.repository.js';
import { importInterview } from '../src/modules/interview/interview-import.js';

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--') args.shift();
  const { values } = parseArgs({ args, options: {
    file: { type: 'string' }, first: { type: 'string' }, last: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
  } });
  if (!values.file || values.first !== '1' || values.last !== '8') {
    throw new ValidationError('Use --file <markdown> --first 1 --last 8 [--dry-run].');
  }
  const file = await open(values.file, 'r');
  let markdown: string;
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > INTERVIEW_FILE_BYTES) throw new ValidationError('Expected a Markdown file up to 1 MiB.');
    // Bound the read even if the source grows after stat().
    const buffer = Buffer.alloc(INTERVIEW_FILE_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, null);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > INTERVIEW_FILE_BYTES) throw new ValidationError('Markdown exceeds 1 MiB.');
    markdown = buffer.subarray(0, length).toString('utf8');
  } finally { await file.close(); }
  const blocks = parseInterviewMarkdown(markdown);
  if (values['dry-run']) {
    console.log(JSON.stringify({ dryRun: true, blocks: blocks.map((block) => ({
      questionNumber: block.questionNumber, characters: block.text.length,
    })) }));
    return;
  }
  const env = loadEnv();
  if (env.EMBEDDING_DIMENSIONS !== 1536) throw new ValidationError('Embedding dimensions must be 1536.');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL }) });
  try {
    const imported = await importInterview(markdown, new InterviewRepository(prisma), new OpenAIEmbeddingProvider({
      apiKey: env.EMBEDDING_API_KEY, model: env.EMBEDDING_MODEL,
    }), env.EMBEDDING_MODEL, AbortSignal.timeout(30_000));
    console.log(JSON.stringify({ imported }));
  } finally { await prisma.$disconnect(); }
}

main().catch((error: unknown) => {
  // Node/Prisma errors may include source paths, query text or provider payloads.
  console.error(JSON.stringify({ error: error instanceof AppError ? error.code : 'INTERVIEW_IMPORT_FAILED',
    message: error instanceof AppError ? error.message : 'Import failed; check file access, database and embedding configuration.' }));
  process.exitCode = 1;
});
