import { subject } from '@casl/ability';
import { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';

import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';

import { Event } from '@openathlete/database';
import {
  AiTask,
  ConfirmPlanImportDto,
  ConfirmPlanImportResultDto,
  CreateEventDto,
  EVENT_TYPE,
  PlanImportResultDto,
  PlanImportSession,
  PlanImportStatus,
  createEventDtoSchema,
} from '@openathlete/shared';

import {
  addDaysToDateKey,
  validTimeZone,
  zonedInstant,
} from 'src/common/utils/time-zone';
import { planImportAgent } from 'src/mastra/agents';
import { planImportOutputSchema } from 'src/mastra/agents/outputs';
import { AiModelResolverService, AiService } from 'src/modules/ai';
import { CaslAbilityFactory } from 'src/modules/auth';
import { AuthUser } from 'src/modules/auth/decorators/user.decorator';
import { EventService } from 'src/modules/core/services/event.service';
import { QueueService } from 'src/modules/queue/queue.service';

import { extractPdfText } from './pdf-text';

/** A monthly plan PDF is a handful of pages; 15 MB is generous */
export const MAX_PLAN_PDF_BYTES = 15 * 1024 * 1024;

/** Drafts live two hours: long enough to review, gone before they pile up */
const DRAFT_TTL_SECONDS = 2 * 3600;

const DEFAULT_SESSION_SECONDS = 60 * 60;

interface PlanImportMeta {
  userId: number;
  fileName: string;
}

interface StoredDraft {
  status: PlanImportStatus;
  errorCode: string | null;
  draft: unknown;
}

const key = (id: string, part: string) => `plan-import:${id}:${part}`;

@Injectable()
export class PlanImportService {
  private readonly logger = new Logger(PlanImportService.name);

  constructor(
    @InjectQueue('plan-import') private readonly planImportQueue: Queue,
    private readonly queues: QueueService,
    private readonly aiModelResolver: AiModelResolverService,
    private readonly aiService: AiService,
    private readonly abilities: CaslAbilityFactory,
    private readonly events: EventService,
  ) {}

  private async redis() {
    return this.planImportQueue.client;
  }

  /**
   * Saves the PDF and queues its extraction. The draft and the file share a
   * TTL: nothing of the upload outlives the review window.
   */
  async submit(
    user: AuthUser,
    file: { originalname: string; buffer: Buffer } | undefined,
  ): Promise<PlanImportResultDto> {
    if (!file?.buffer?.length) {
      throw new BadRequestException('PDF_MISSING');
    }
    if (!file.buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      throw new BadRequestException('PDF_INVALID');
    }
    const planImportId = randomUUID();
    const redis = await this.redis();
    const meta: PlanImportMeta = {
      userId: user.userId,
      fileName: file.originalname,
    };
    const ttl = { EX: DRAFT_TTL_SECONDS };
    await redis.set(key(planImportId, 'meta'), JSON.stringify(meta), ttl);
    await redis.set(
      key(planImportId, 'pdf'),
      file.buffer.toString('base64'),
      ttl,
    );
    await redis.set(
      key(planImportId, 'state'),
      JSON.stringify({ status: 'PROCESSING', errorCode: null, draft: null }),
      ttl,
    );
    await this.queues.addPlanImportJob(planImportId, user.userId);
    return { planImportId, status: 'PROCESSING', errorCode: null, draft: null };
  }

  async getResult(
    user: AuthUser,
    planImportId: string,
  ): Promise<PlanImportResultDto> {
    const stored = await this.readStored(planImportId, user.userId);
    return {
      planImportId,
      status: stored.status,
      errorCode: stored.errorCode,
      draft: (stored.draft as PlanImportResultDto['draft']) ?? null,
    };
  }

  /**
   * The queue's work: PDF text → agent → draft. Every failure lands in the
   * stored state, so the polling coach sees a reason rather than a timeout.
   */
  async process(planImportId: string, userId: number): Promise<void> {
    const redis = await this.redis();
    const stateKey = key(planImportId, 'state');
    try {
      const current = await this.readStored(planImportId, userId);
      // A retry of a finished job does nothing: the draft is already there
      if (current.status === 'READY') return;
    } catch (error) {
      if (error instanceof NotFoundException) return;
      throw error;
    }

    const fail = async (errorCode: string, error?: unknown) => {
      if (error) {
        this.logger.warn(
          `Plan import ${planImportId} failed (${errorCode}): ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      await redis.set(
        stateKey,
        JSON.stringify({ status: 'FAILED', errorCode, draft: null }),
        { EX: DRAFT_TTL_SECONDS },
      );
    };

    const encoded = await redis.get(key(planImportId, 'pdf'));
    if (!encoded) {
      await fail('PDF_EXPIRED');
      return;
    }

    let text: string;
    try {
      text = await extractPdfText(Buffer.from(encoded, 'base64'));
    } catch (error) {
      await fail('PDF_UNREADABLE', error);
      return;
    }
    if (text.length < 40) {
      await fail('PDF_UNREADABLE');
      return;
    }

    let model;
    try {
      model = await this.aiModelResolver.resolveForUser(
        AiTask.PLAN_IMPORT,
        userId,
      );
    } catch (error) {
      await fail(
        error instanceof Error && 'code' in error
          ? String((error as { code: unknown }).code)
          : 'AI_NOT_CONFIGURED',
        error,
      );
      return;
    }

    try {
      const draft = await this.aiService.generateObject(
        planImportAgent,
        model,
        `Extract the training plan from this PDF text.\n\nPLAN TEXT:\n${text}`,
        planImportOutputSchema,
      );
      await redis.set(
        stateKey,
        JSON.stringify({ status: 'READY', errorCode: null, draft }),
        { EX: DRAFT_TTL_SECONDS },
      );
    } catch (error) {
      await fail('AI_PROVIDER_ERROR', error);
      return;
    }
  }

  /**
   * Turns the reviewed draft into calendar events, one per athlete and
   * session. The body carries the draft the coach saw (and possibly edited):
   * the stored one is only checked for ownership.
   */
  async confirm(
    user: AuthUser,
    planImportId: string,
    dto: ConfirmPlanImportDto,
  ): Promise<ConfirmPlanImportResultDto> {
    await this.readStored(planImportId, user.userId);

    const timeZone = validTimeZone(dto.timeZone);
    const time = dto.time ?? '09:00';

    const ability = await this.abilities.getFor({ user });
    const refused = dto.athleteIds.filter(
      (athleteId) =>
        !ability.can('create', subject('Event', { athleteId } as Event)),
    );
    if (refused.length > 0) {
      throw new ForbiddenException(
        `Not allowed to plan for athletes: ${refused.join(', ')}`,
      );
    }

    const sessions: { date: string; session: PlanImportSession }[] = [];
    for (const week of dto.draft.weeks) {
      for (const session of week.sessions) {
        sessions.push({
          date: addDaysToDateKey(
            dto.startDate,
            week.weekIndex * 7 + session.dayOfWeek - 1,
          ),
          session,
        });
      }
    }
    if (sessions.length === 0) {
      throw new BadRequestException('The draft has no session to schedule');
    }

    const eventIds: number[] = [];
    const athletes: ConfirmPlanImportResultDto['athletes'] = [];
    for (const athleteId of dto.athleteIds) {
      let created = 0;
      let failed = 0;
      for (const { date, session } of sessions) {
        const startDate = zonedInstant(date, time, timeZone);
        const endDate = new Date(
          startDate.getTime() +
            (session.goalDuration || DEFAULT_SESSION_SECONDS) * 1000,
        );
        const candidate: CreateEventDto = {
          type: EVENT_TYPE.TRAINING,
          athleteId,
          name: session.name,
          description: session.description,
          sport: session.sport,
          startDate,
          endDate,
          goalDistance: session.goalDistance ?? null,
          goalDuration: session.goalDuration ?? null,
          workout: session.steps?.length ? { steps: session.steps } : null,
        };
        const parsed = createEventDtoSchema.safeParse(candidate);
        if (!parsed.success) {
          failed++;
          continue;
        }
        try {
          const event = await this.events.createEvent(user, parsed.data);
          eventIds.push(event.eventId);
          created++;
        } catch (error) {
          failed++;
          this.logger.warn(
            `Plan import ${planImportId}: session "${session.name}" for athlete ${athleteId} failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      athletes.push({ athleteId, created, failed });
    }

    if (eventIds.length === 0) {
      throw new ServiceUnavailableException(
        'No session could be scheduled from this draft',
      );
    }
    return { batchId: planImportId, eventIds, athletes };
  }

  private async readStored(
    planImportId: string,
    userId: number,
  ): Promise<StoredDraft> {
    const redis = await this.redis();
    const [metaRaw, stateRaw] = await Promise.all([
      redis.get(key(planImportId, 'meta')),
      redis.get(key(planImportId, 'state')),
    ]);
    if (!metaRaw || !stateRaw) {
      throw new NotFoundException('Plan import not found or expired');
    }
    const meta = JSON.parse(metaRaw) as PlanImportMeta;
    if (meta.userId !== userId) {
      throw new NotFoundException('Plan import not found or expired');
    }
    return JSON.parse(stateRaw) as StoredDraft;
  }
}
