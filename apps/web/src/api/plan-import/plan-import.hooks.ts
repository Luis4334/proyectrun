import { eventKeys } from '@/api/event/event.keys';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { ConfirmPlanImportDto } from '@openathlete/shared';

import { PlanImportAPI } from './plan-import.api';
import { planImportKeys } from './plan-import.keys';

export function useUploadPlanImportMutation() {
  return useMutation({
    mutationFn: (file: File) => PlanImportAPI.upload(file),
  });
}

/** Polls while the extraction runs, then holds the draft for review. */
export function usePlanImportQuery(planImportId: string | null) {
  return useQuery({
    enabled: !!planImportId,
    queryFn: () => PlanImportAPI.get(planImportId as string),
    queryKey: [planImportKeys.result(planImportId ?? '')],
    refetchInterval: (query) =>
      query.state.data?.status === 'PROCESSING' ? 3000 : false,
  });
}

export function useConfirmPlanImportMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      planImportId,
      body,
    }: {
      planImportId: string;
      body: ConfirmPlanImportDto;
    }) => PlanImportAPI.confirm(planImportId, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [eventKeys.root] });
    },
  });
}
