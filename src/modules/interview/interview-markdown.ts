import { ValidationError } from '../../common/errors/app-error.js';

export interface InterviewBlock { questionNumber: number; text: string }
export const INTERVIEW_CORPUS = 'pika-interview-v1';
export const INTERVIEW_FILE_BYTES = 1024 * 1024;

/** This importer intentionally supports numbered level-three questions 1–8 only. */
export function parseInterviewMarkdown(markdown: string): InterviewBlock[] {
  if (Buffer.byteLength(markdown, 'utf8') > INTERVIEW_FILE_BYTES) {
    throw new ValidationError('Markdown exceeds 1 MiB.');
  }
  const blocks: InterviewBlock[] = [];
  let current: { questionNumber: number; lines: string[] } | undefined;
  let fence: { marker: string; length: number } | undefined;
  const finish = () => {
    if (!current) return;
    const text = current.lines.join('\n').trim();
    if (!current.lines.slice(1).some((line) => line.trim() && !/^\s*#+\s/.test(line))) {
      throw new ValidationError(`Question ${current.questionNumber} has no answer.`);
    }
    if (text.length > 10_000) throw new ValidationError(`Question ${current.questionNumber} exceeds 10000 characters.`);
    blocks.push({ questionNumber: current.questionNumber, text });
    current = undefined;
  };
  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      current?.lines.push(line);
      if (delimiter && delimiter[1]![0] === fence.marker && delimiter[1]!.length >= fence.length
        && !delimiter[2]!.trim()) fence = undefined;
      continue;
    }
    if (delimiter) {
      fence = { marker: delimiter[1]![0]!, length: delimiter[1]!.length };
      current?.lines.push(line);
      continue;
    }
    if (/^ {0,3}#{1,3}\s/.test(line)) {
      finish();
      const heading = /^ {0,3}###\s+(\d+)\.\s+\S/.exec(line);
      const questionNumber = heading ? Number(heading[1]) : 0;
      if (questionNumber >= 1 && questionNumber <= 8) current = { questionNumber, lines: [line] };
      continue;
    }
    current?.lines.push(line);
  }
  if (fence) throw new ValidationError('Markdown has an unclosed code fence.');
  finish();
  if (blocks.length !== 8 || blocks.some((block, index) => block.questionNumber !== index + 1)) {
    throw new ValidationError('Expected exactly one consecutive question 1 through 8.');
  }
  return blocks;
}
