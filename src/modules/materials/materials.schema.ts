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
const boundedArray = <T extends z.ZodTypeAny>(entry: T, max: number) =>
  z
    .custom<unknown[]>((value) => Array.isArray(value) && value.length <= max, {
      message: `Expected at most ${max} items`,
    })
    .pipe(z.array(entry));

const block = z
  .object({
    key: materialKey,
    title: text(300),
    body: text(10000),
    senior: text(10000).optional(),
    example: text(10000).optional(),
    keywords: boundedArray(keyword, 20).transform((values) => [...new Set(values)]),
  })
  .strict();

export const materialDocument = z
  .object({
    key: materialKey,
    title: text(300),
    type: materialType,
    blocks: boundedArray(block, 100)
      .refine((blocks) => blocks.length > 0, 'Expected at least one block')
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
export const materialsQuery = z
  .object({
    query: text(2000),
    type: materialType.optional(),
    preferredTags: boundedArray(keyword, 20).optional(),
    answeredOnly: z.boolean().optional(),
  })
  .strict()
  .refine(
    ({ type, answeredOnly }) => answeredOnly === undefined || type === 'questions_answers',
    'answeredOnly requires questions_answers',
  );
export type MaterialsQuery = z.infer<typeof materialsQuery>;
export type MaterialDocument = z.infer<typeof materialDocument>;
export type MaterialBlock = z.infer<typeof block>;

export const libraryQuery = z
  .object({
    type: z.enum(['all', ...materialType.options]).default('all'),
    keyword: keyword.optional(),
    keywords: z
      .union([keyword, boundedArray(keyword, 100)])
      .transform((values) => [...new Set(Array.isArray(values) ? values : [values])])
      .optional(),
    untagged: z.literal('true').optional(),
    page: z
      .string()
      .regex(/^[1-9]\d{0,6}$/)
      .default('1')
      .transform(Number),
  })
  .strict()
  .refine(
    ({ keyword, keywords, untagged }) => !keyword || (!keywords && !untagged),
    'Use either the legacy keyword or the topic selection',
  );

export type LibraryQuery = z.infer<typeof libraryQuery>;
