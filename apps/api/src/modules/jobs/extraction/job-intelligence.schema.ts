import { z } from 'zod';

/** Pydantic `max_length` counts Unicode code points, not UTF-16 units. */
function text(min: number, max: number) {
  return z
    .string()
    .min(min)
    .refine((value) => value.length <= max || [...value].length <= max, {
      message: `must be at most ${max} characters`,
    });
}

const priority = z.enum(['REQUIRED', 'PREFERRED', 'UNSPECIFIED']);
const sourceField = z.enum([
  'TITLE',
  'SUMMARY',
  'DESCRIPTION',
  'REQUIREMENTS',
  'RESPONSIBILITIES',
]);
const degree = z.enum([
  'HIGH_SCHOOL',
  'ASSOCIATE',
  'BACHELOR',
  'MASTER',
  'DOCTORATE',
]);
const confidence = z.number().min(0).max(1);

const skillDictionaryItem = z.strictObject({
  id: text(1, 100),
  name: text(1, 200),
  normalizedName: text(1, 200),
  isSoft: z.boolean().optional(),
});
const skillAliasItem = z.strictObject({
  skillId: text(1, 100),
  alias: text(1, 200),
});

export const jobIntelligenceRequestSchema = z.strictObject({
  title: text(1, 200),
  summary: text(0, 2_000).nullish(),
  description: text(1, 100_000),
  requirements: text(0, 50_000).nullish(),
  responsibilities: text(0, 50_000).nullish(),
  skills: z.array(skillDictionaryItem).max(5_000),
  aliases: z.array(skillAliasItem).max(10_000),
});

const evidence = z.strictObject({ sourceField, text: z.string() });

export const jobIntelligenceResponseSchema = z.strictObject({
  version: z.literal('1'),
  detectedLanguage: z.string().nullable(),
  skills: z.array(
    z.strictObject({
      skillId: z.string(),
      matchedText: z.string(),
      priority,
      evidence,
      confidence,
    }),
  ),
  softSkills: z
    .array(
      z.strictObject({
        skillId: z.string(),
        matchedText: z.string(),
        evidence,
        confidence,
      }),
    )
    .default([]),
  experience: z
    .strictObject({
      minMonths: z.number().int().min(0),
      maxMonths: z.number().int().min(0).nullable(),
      priority,
      evidence,
      confidence,
    })
    .nullable(),
  education: z
    .strictObject({
      minimumDegree: degree,
      rawDegree: z.string(),
      priority,
      evidence,
      confidence,
    })
    .nullable(),
  textRequirements: z.array(
    z.strictObject({
      kind: z.enum(['RESPONSIBILITY', 'DOMAIN', 'UNMAPPED']),
      text: z.string(),
      priority,
      evidence,
      confidence,
    }),
  ),
  warnings: z.array(z.string()),
});
