import { Job } from 'bullmq';

import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Optional, forwardRef } from '@nestjs/common';

import { AnalyticsService } from 'src/modules/analytics/analytics.service';
import { reportJobFailure } from 'src/modules/analytics/job-failure';
import { PlanImportService } from 'src/modules/plan-import/plan-import.service';

import { PlanImportJobData } from '../queue.service';

/**
 * Extracts a coach's plan PDF into a draft. The service writes the outcome
 * (READY with the draft, or FAILED with a code) to Redis itself, so a retry
 * can only ever re-do safe work.
 */
@Processor('plan-import', { concurrency: 2 })
export class PlanImportProcessor extends WorkerHost {
  constructor(
    @Inject(forwardRef(() => PlanImportService))
    private readonly planImports: PlanImportService,
    @Optional() private readonly analytics?: AnalyticsService,
  ) {
    super();
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<PlanImportJobData>, error: Error) {
    reportJobFailure(this.analytics, job, error);
  }

  async process(job: Job<PlanImportJobData>) {
    await this.planImports.process(job.data.planImportId, job.data.userId);
    return { result: 'done' };
  }
}
