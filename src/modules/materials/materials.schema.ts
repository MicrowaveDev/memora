import { z } from 'zod';

export const uploadLimit = 1024 * 1024;
export const materialKey = z
  .string()
  .max(100)
  .regex(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/);
export const materialType = z.enum(['questions_answers', 'project']);
const text = (max: number) =>
  z
    .string()
    .transform((value) => value.replace(/\r\n?/g, '\n').trim())
    .pipe(
      z
        .string()
        .min(1)
        .max(max)
        .refine(
          (value) => !value.includes('\0') && !/[\uD800-\uDFFF]/u.test(value),
          'Invalid Unicode text',
        ),
    );
export const keyword = text(60)
  .transform((value) => value.toLowerCase())
  .pipe(z.string().max(60));
const block = z
  .object({
    key: materialKey,
    title: text(300),
    body: text(10000),
    keywords: z
      .array(keyword)
      .max(20)
      .transform((values) => [...new Set(values)]),
  })
  .strict();

export const materialDocument = z
  .object({
    key: materialKey,
    title: text(300),
    type: materialType,
    blocks: z
      .array(block)
      .min(1)
      .max(100)
      .refine(
        (blocks) => new Set(blocks.map(({ key }) => key)).size === blocks.length,
        'Duplicate block key',
      ),
  })
  .strict();

export const revision = z.number().int().min(0).max(2147483646);
export const putMaterial = z
  .object({ expectedRevision: revision, document: materialDocument })
  .strict();
export const deleteMaterial = z.object({ expectedRevision: revision.min(1) }).strict();
export const materialsQuery = z.object({ query: text(2000) }).strict();
export type MaterialDocument = z.infer<typeof materialDocument>;
export type MaterialBlock = z.infer<typeof block>;
