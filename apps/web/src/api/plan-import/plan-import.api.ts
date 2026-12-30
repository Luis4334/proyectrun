import client, { routes } from '@/utils/axios';

import {
  ConfirmPlanImportDto,
  ConfirmPlanImportResultDto,
  PlanImportResultDto,
} from '@openathlete/shared';

export class PlanImportAPI {
  static async upload(file: File): Promise<PlanImportResultDto> {
    const form = new FormData();
    form.append('file', file);
    const res = await client.post<PlanImportResultDto>(
      routes.planImport.create,
      form,
    );
    return res.data;
  }

  static async get(planImportId: string): Promise<PlanImportResultDto> {
    const res = await client.get<PlanImportResultDto>(
      routes.planImport.get(planImportId),
    );
    return res.data;
  }

  static async confirm(
    planImportId: string,
    body: ConfirmPlanImportDto,
  ): Promise<ConfirmPlanImportResultDto> {
    const res = await client.post<ConfirmPlanImportResultDto>(
      routes.planImport.confirm(planImportId),
      body,
    );
    return res.data;
  }
}
