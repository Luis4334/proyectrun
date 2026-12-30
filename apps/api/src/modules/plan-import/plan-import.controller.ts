import { ZodValidationPipe } from 'nestjs-zod';

import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

import {
  ConfirmPlanImportDto,
  confirmPlanImportSchema,
} from '@openathlete/shared';

import { UserTypeGuard } from 'src/modules/auth';
import { AuthUser, JwtUser } from 'src/modules/auth/decorators/user.decorator';

import { MAX_PLAN_PDF_BYTES, PlanImportService } from './plan-import.service';

type MulterFile = {
  fieldname: string;
  originalname: string;
  encoding: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
};

@ApiTags('Plan Import')
@Controller('plan-import')
export class PlanImportController {
  constructor(private readonly service: PlanImportService) {}

  @UseGuards(AuthGuard('jwt'), UserTypeGuard)
  @ApiBearerAuth()
  @Post()
  @ApiOperation({
    summary: 'Upload a monthly plan PDF',
    description:
      "Multipart `file` (one PDF, up to 15 MB). The text is extracted and an AI agent turns it into weeks of structured sessions, asynchronously. Poll GET /plan-import/:id until READY, review the draft, then POST /plan-import/:id/confirm to schedule it. Runs on the user's own AI key or the instance's. The upload and its draft expire after two hours.",
  })
  @ApiResponse({ status: 201, description: 'Queued: status PROCESSING' })
  @ApiResponse({
    status: 400,
    description: 'PDF_MISSING (no file) or PDF_INVALID (not a PDF)',
  })
  @ApiResponse({ status: 413, description: 'PDF too large' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_PLAN_PDF_BYTES, files: 1, fields: 0, parts: 2 },
    }),
  )
  upload(
    @JwtUser() user: AuthUser,
    @UploadedFile() file: MulterFile | undefined,
  ) {
    return this.service.submit(user, file);
  }

  @UseGuards(AuthGuard('jwt'), UserTypeGuard)
  @ApiBearerAuth()
  @Get(':id')
  @ApiOperation({
    summary: 'Read a plan import',
    description:
      'Returns PROCESSING, READY with the extracted draft (weeks of sessions the coach can edit), or FAILED with an errorCode.',
  })
  @ApiResponse({ status: 200, description: 'Import state and draft' })
  @ApiResponse({ status: 404, description: 'Unknown, expired or not yours' })
  get(@JwtUser() user: AuthUser, @Param('id') id: string) {
    return this.service.getResult(user, id);
  }

  @UseGuards(AuthGuard('jwt'), UserTypeGuard)
  @ApiBearerAuth()
  @Post(':id/confirm')
  @ApiOperation({
    summary: 'Schedule a reviewed draft',
    description:
      "Creates the draft's sessions as training events on the chosen athletes' calendars, one per week day, at `time` in `timeZone` (default 09:00). Only athletes the user may plan for are accepted; sessions that fail validation are reported per athlete.",
  })
  @ApiResponse({ status: 201, description: 'Events created' })
  @ApiResponse({
    status: 403,
    description: 'An athlete in the list cannot be planned for',
  })
  @ApiResponse({ status: 404, description: 'Unknown, expired or not yours' })
  confirm(
    @JwtUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(confirmPlanImportSchema))
    body: ConfirmPlanImportDto,
  ) {
    return this.service.confirm(user, id, body);
  }
}
