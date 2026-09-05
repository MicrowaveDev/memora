import 'dotenv/config';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

const BASE_URL = process.env.MEMORA_BASE_URL ?? 'http://localhost:3000';

interface AgentMemoryUsed {
  id: string;
  content: string;
  origin: string;
  score: number;
}

interface AgentChatResponse {
  response: string;
  memoriesUsed: AgentMemoryUsed[];
  error?: { code: string; message: string };
}

async function chat(message: string): Promise<AgentChatResponse> {
  const res = await fetch(`${BASE_URL}/api/v1/agent/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message }),
  });
  return (await res.json()) as AgentChatResponse;
}

/**
 * Minimal interactive CLI over the demo agent (POST /api/v1/agent/chat) — no
 * TUI framework, no client-side conversation history. Each turn is an
 * independent request; cross-turn memory comes entirely from what Memora
 * persisted, which is the whole point of the project (see README).
 */
async function main(): Promise<void> {
  console.log('Memora CLI Demo');
  console.log('================\n');
  console.log(`Talking to Memora at ${BASE_URL}.`);

  try {
    const health = await fetch(`${BASE_URL}/health`);
    if (!health.ok) throw new Error(`status ${health.status}`);
  } catch (err) {
    console.error(`\nCould not reach Memora at ${BASE_URL}.`);
    console.error('Start the server first, e.g. `pnpm dev` or `docker compose up`.');
    console.error(`(${(err as Error).message})`);
    process.exit(1);
  }

  console.log('Type a message and press Enter. Type "exit" to quit.\n');

  const rl = createInterface({ input: stdin, output: stdout });
  for (;;) {
    let message: string;
    try {
      message = await rl.question('You: ');
    } catch {
      // stdin closed (e.g. piped input ran out) — end the session like "exit".
      break;
    }
    const trimmed = message.trim();
    if (trimmed.toLowerCase() === 'exit') break;
    if (!trimmed) continue;

    const result = await chat(trimmed);
    if (result.error) {
      console.log(`Agent: [error ${result.error.code}] ${result.error.message}\n`);
      continue;
    }

    console.log(`Agent: ${result.response}`);
    if (result.memoriesUsed.length > 0) {
      console.log('\nMemories used:');
      for (const m of result.memoriesUsed) {
        console.log(`  - [${m.origin}] ${m.content}`);
      }
    }
    console.log();
  }

  rl.close();
  console.log('Goodbye.');
}

main().catch((err) => {
  console.error('Demo failed:', err);
  process.exit(1);
});
