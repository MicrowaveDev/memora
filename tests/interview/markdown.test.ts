import { describe, expect, it } from 'vitest';
import { parseInterviewMarkdown } from '../../src/modules/interview/interview-markdown.js';
import { markdown } from './fixtures.js';

describe('prepared Markdown selection', () => {
  it('keeps eight complete blocks with nested follow-ups, excludes question nine and normalizes CRLF', () => {
    const source = `${markdown}\n\n### 9. Excluded?\n\nNever imported.\n`;
    const blocks = parseInterviewMarkdown(source.replace(/\n/g, '\r\n'));
    expect(blocks.map((b) => b.questionNumber)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(blocks[0]!.text).toBe(markdown.split('\n\n### 2.')[0]);
    expect(blocks[7]!.text).toContain('#### What happened next?');
    expect(blocks.some((b) => b.text.includes('Never imported'))).toBe(false);
  });

  it('ignores heading-like content inside backtick and tilde fences', () => {
    for (const fence of ['```', '~~~~']) {
      const source = markdown.replace('#### What happened next?', `${fence}\n### 2. Fake heading\n${fence}\n\n#### What happened next?`);
      expect(parseInterviewMarkdown(source)).toHaveLength(8);
    }
  });

  it('rejects missing, duplicate, reordered, empty, oversized and unclosed-fence input', () => {
    const invalid = [markdown.replace('### 8.', '### 9.'), `${markdown}\n\n### 8. Again\nAnswer`,
      markdown.replace('### 2.', '### 3.').replace('### 4.', '### 2.'),
      markdown.replace(/### 1\.[\s\S]*?(?=### 2\.)/, '### 1. Empty?\n\n'),
      markdown.replace('I practiced orchard', 'x'.repeat(10_001)), `${markdown}\n\n\x60\x60\x60`,
      'x'.repeat(1024 * 1024 + 1)];
    for (const source of invalid) expect(() => parseInterviewMarkdown(source)).toThrow();
  });
});
