import { open, readFile } from 'node:fs/promises';
import { parse } from 'dotenv';
import {
  materialDocument,
  materialsQuery,
  materialKey,
  revision,
  uploadLimit,
} from './modules/materials/materials.schema.js';

const help = `Usage: node dist/cli.js [--env-file PATH] COMMAND
  materials list
  materials get KEY
  materials put FILE --if-revision N
  materials remove KEY --if-revision N
  search "query" [--preferred-tag TAG]

Set MEMORA_URL and MEMORA_TOKEN in the env file (default ./.env).
Process environment overrides the file. Use HTTPS or loopback HTTP.
Source example:
{"key":"sample","title":"Sample","type":"questions_answers","blocks":[{"key":"first","title":"How did it work?","body":"An invented answer.","keywords":["backend"]}]}
Optional senior and example strings accompany body (Simple). Label hypothetical examples explicitly.
Use type project for project sections. Each block has its own keywords.
Write the document value from get to the input file before editing.
Use revision 0 for creation and the revision from get for edits and removals.
After a revision conflict, read the current source and resolve it before retrying.
After a timeout or lost reply, use get or retry the same payload to confirm.
`;

class CliError extends Error {
  constructor(
    readonly code: string,
    readonly status?: number,
  ) {
    super(code);
  }
}

const allowedErrors = new Set([
  'UNAUTHORIZED',
  'REVISION_CONFLICT',
  'VALIDATION_ERROR',
  'REINDEX_REQUIRED',
  'MATERIAL_NOT_FOUND',
  'PAYLOAD_TOO_LARGE',
  'SEARCH_NOT_CALIBRATED',
  'MATERIALS_TIMEOUT',
  'EMBEDDING_GENERATION_FAILED',
  'INTERNAL_ERROR',
]);

async function settings(file: string) {
  let values: Record<string, string> = {};
  try {
    values = parse(await readFile(file));
  } catch (error) {
    if (!(
      error instanceof Error &&
      'code' in error &&
      error.code === 'ENOENT' &&
      file === '.env'
    )) {
      throw new CliError('ENV_FILE_ERROR');
    }
  }

  const token = process.env.MEMORA_TOKEN ?? values.MEMORA_TOKEN;
  if (!token || !/^[A-Za-z0-9_-]{43,256}$/.test(token)) throw new CliError('TOKEN_REQUIRED');
  let url: URL;
  try {
    url = new URL(process.env.MEMORA_URL ?? values.MEMORA_URL ?? '');
  } catch {
    throw new CliError('INVALID_URL');
  }
  const loopback = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && (url.protocol !== 'http:' || !loopback)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  ) {
    throw new CliError('INVALID_URL');
  }
  return { url, token };
}

async function source(file: string) {
  const handle = await open(file).catch(() => {
    throw new CliError('SOURCE_FILE_ERROR');
  });
  let bytes: Buffer;
  try {
    const buffer = Buffer.alloc(uploadLimit + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    bytes = buffer.subarray(0, length);
  } catch {
    throw new CliError('SOURCE_FILE_ERROR');
  } finally {
    await handle.close();
  }
  if (bytes.length > uploadLimit) throw new CliError('PAYLOAD_TOO_LARGE');
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return materialDocument.parse(JSON.parse(text));
  } catch {
    throw new CliError('INVALID_DOCUMENT');
  }
}

async function command(args: string[]) {
  const [group, sub, operand, flag, version] = args;
  if (
    group === 'search' &&
    (args.length === 2 || (args.length === 4 && operand === '--preferred-tag')) &&
    sub?.trim()
  ) {
    const input = materialsQuery.safeParse({
      query: sub,
      preferredTags: flag === undefined ? undefined : [flag],
    });
    if (!input.success) throw new CliError('USAGE');
    return { path: '/v1/materials/search', method: 'POST', body: input.data };
  }
  if (group !== 'materials') throw new CliError('USAGE');
  if (sub === 'list' && args.length === 2) return { path: '/api/materials', method: 'GET' };
  if (sub === 'get' && args.length === 3 && materialKey.safeParse(operand).success) {
    return { path: `/api/materials/${operand}`, method: 'GET' };
  }
  if (
    (sub === 'put' || sub === 'remove') &&
    args.length === 5 &&
    operand &&
    flag === '--if-revision' &&
    version &&
    /^\d+$/.test(version)
  ) {
    const parsed = revision.safeParse(Number(version));
    if (!parsed.success) throw new CliError('INVALID_REVISION');
    const expectedRevision = parsed.data;
    if (sub === 'put') {
      const document = await source(operand);
      return {
        path: `/api/materials/${document.key}`,
        method: 'PUT',
        body: { expectedRevision, document },
      };
    }
    if (!expectedRevision) throw new CliError('INVALID_REVISION');
    if (!materialKey.safeParse(operand).success) throw new CliError('INVALID_KEY');
    return { path: `/api/materials/${operand}`, method: 'DELETE', body: { expectedRevision } };
  }
  throw new CliError('USAGE');
}

async function main(args: string[]) {
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    process.stdout.write(help);
    return;
  }
  let envFile = '.env';
  if (args[0] === '--env-file' && args[1]) {
    envFile = args[1];
    args = args.slice(2);
  }
  const request = await command(args);
  const { token, url } = await settings(envFile);
  const body = request.body === undefined ? undefined : JSON.stringify(request.body);
  if (body !== undefined && Buffer.byteLength(body) > uploadLimit)
    throw new CliError('PAYLOAD_TOO_LARGE');

  const signal = AbortSignal.timeout(65000);
  try {
    const response = await fetch(new URL(request.path, url), {
      method: request.method,
      redirect: 'error',
      signal,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body,
    });
    if (!response.ok) {
      const data = (await response.json().catch(() => null)) as {
        error?: { code?: string };
      } | null;
      const code = data?.error?.code;
      throw new CliError(code && allowedErrors.has(code) ? code : 'HTTP_ERROR', response.status);
    }
    const result: unknown = await response.json();
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError(signal.aborted ? 'REQUEST_TIMEOUT' : 'REQUEST_FAILED');
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  const failure = error instanceof CliError ? error : new CliError('CLI_ERROR');
  process.stderr.write(`${failure.code}${failure.status ? ` ${failure.status}` : ''}\n`);
  process.exitCode = 1;
}
