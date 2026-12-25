import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { markdown } from './fixtures.js';

describe('interview CLI boundaries', () => {
  it('dry-runs without database/key, prints counts only and rejects unsupported ranges', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'memora-cli-test-'));
    const file = path.join(dir, 'invented.md');
    try {
      await writeFile(file, markdown);
      const run = (last: string) => spawnSync(process.execPath,
        ['--import', 'tsx', 'scripts/import-interview.ts', '--', '--file', file, '--first', '1', '--last', last, '--dry-run'],
        { encoding: 'utf8', env: { ...process.env, DATABASE_URL: '', EMBEDDING_API_KEY: '' } });
      const good = run('8');
      expect(good.status).toBe(0);
      const report = JSON.parse(good.stdout);
      expect(report.dryRun).toBe(true);
      expect(report.blocks).toHaveLength(8);
      expect(good.stdout).not.toContain('orchard');
      expect(good.stdout + good.stderr).not.toContain(dir);
      const invalid = run('9');
      expect(invalid.status).toBe(1);
      expect(invalid.stdout + invalid.stderr).not.toContain(dir);
    } finally { await rm(dir, { recursive: true }); }
  });
});
