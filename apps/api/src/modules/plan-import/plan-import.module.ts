import { Module, forwardRef } from '@nestjs/common';

import { AiModule } from '../ai';
import { AuthModule } from '../auth';
import { CoreModule } from '../core/core.module';
import { QueueModule } from '../queue/queue.module';
import { PlanImportController } from './plan-import.controller';
import { PlanImportService } from './plan-import.service';

@Module({
  imports: [
    AiModule,
    AuthModule,
    forwardRef(() => CoreModule),
    forwardRef(() => QueueModule),
  ],
  controllers: [PlanImportController],
  providers: [PlanImportService],
  exports: [PlanImportService],
})
export class PlanImportModule {}
