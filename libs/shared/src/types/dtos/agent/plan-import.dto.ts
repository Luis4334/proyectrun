import { z } from 'zod';

import { SPORT_TYPE, WORKOUT_STEP_TYPE } from '../../misc';
import { createWorkoutStepDtoSchema } from '../core/workout.dto';

/**
 * One session a coach's plan PDF describes, before it lands on a calendar.
 * `dayOfWeek` is 1 (Monday) to 7 (Sunday) inside `weekIndex`, so the same
 * draft can be scheduled on any week. Sessions with no steps still import:
 * the notes keep what the PDF said.
 */
export const planImportSessionSchema = z.object({
  /** 1 = Monday … 7 = Sunday, inside the week */
  dayOfWeek: z.number().int().min(1).max(7).describe('1 = Monday, 7 = Sunday'),
  name: z.string().trim().min(1).max(100),
  sport: z.nativeEnum(SPORT_TYPE).describe('RUNNING for a running plan'),
  description: z.string().default(''),
  /** Seconds, when the plan says how long the session lasts */
  goalDuration: z.number().positive().nullable().optional(),
  /** Meters, when the plan gives a distance */
  goalDistance: z.number().positive().nullable().optional(),
  /** Structured steps when the session is an interval workout */
  steps: z
    .array(createWorkoutStepDtoSchema)
    .max(60)
    .optional()
    .describe(
      'Structured steps (WARMUP, STEADY, INTERVAL_ACTIVE, INTERVAL_REST, COOLDOWN, REPEAT). Empty when the session is a simple run',
    ),
});
export type PlanImportSession = z.infer<typeof planImportSessionSchema>;

export const planImportWeekSchema = z.object({
  /** 0-based index of the week inside the plan */
  weekIndex: z.number().int().min(0).max(52),
  label: z.string().trim().max(100).nullable().optional(),
  sessions: z.array(planImportSessionSchema).max(14),
});
export type PlanImportWeek = z.infer<typeof planImportWeekSchema>;

/** What the PDF agent extracts: the whole monthly plan as weeks and days. */
export const planImportDraftSchema = z.object({
  weeks: z.array(planImportWeekSchema).min(1).max(8),
});
export type PlanImportDraft = z.infer<typeof planImportDraftSchema>;

export const PLAN_IMPORT_STATUSES = ['PROCESSING', 'READY', 'FAILED'] as const;
export type PlanImportStatus = (typeof PLAN_IMPORT_STATUSES)[number];

/** GET /plan-import/:id — the job's state, and the draft once READY. */
export interface PlanImportResultDto {
  planImportId: string;
  status: PlanImportStatus;
  /** Machine-readable reason on FAILED (AI_NOT_CONFIGURED, PDF_UNREADABLE…) */
  errorCode: string | null;
  draft: PlanImportDraft | null;
}

/** POST /plan-import/:id/confirm — schedule the draft for athletes. */
export const confirmPlanImportSchema = z.object({
  /** YYYY-MM-DD of the Monday of week 0 */
  startDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .describe('Monday of the first week, YYYY-MM-DD'),
  athleteIds: z.array(z.number().int().positive()).min(1).max(200),
  /** The (possibly edited) draft to schedule */
  draft: planImportDraftSchema,
  /** Hour:minute local time of every session, the athlete's time zone */
  time: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .optional()
    .describe('HH:MM local start time, defaults to 09:00'),
  timeZone: z.string().optional(),
});
export type ConfirmPlanImportDto = z.infer<typeof confirmPlanImportSchema>;

export interface ConfirmPlanImportResultDto {
  batchId: string;
  eventIds: number[];
  /** Per athlete, how many sessions were created and how many failed */
  athletes: { athleteId: number; created: number; failed: number }[];
}

export { WORKOUT_STEP_TYPE };
