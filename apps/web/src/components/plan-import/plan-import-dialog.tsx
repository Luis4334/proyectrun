import { useGetMyCoachedAthletesQuery } from '@/api/athlete';
import {
  useConfirmPlanImportMutation,
  usePlanImportQuery,
  useUploadPlanImportMutation,
} from '@/api/plan-import';
import { m } from '@/paraglide/messages';
import { getLocale } from '@/paraglide/runtime';
import { getDateLocale } from '@/utils/locales';
import { deviceTimeZone } from '@/utils/time-zone';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { PlanImportDraft, PlanImportSession } from '@openathlete/shared';

import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';

const DAY_MS = 24 * 60 * 60 * 1000;
// 1 January 2024 was a Monday: day 1 + (n-1) gives weekday n
const weekDay = (day: number) =>
  new Intl.DateTimeFormat(getDateLocale(getLocale()), {
    weekday: 'short',
  }).format(new Date(Date.UTC(2024, 0, day)));

const dateKey = (date: Date) => date.toISOString().slice(0, 10);

/** The Monday of `date`'s week, as YYYY-MM-DD */
function mondayOf(date: Date): string {
  const day = (date.getUTCDay() + 6) % 7;
  return dateKey(new Date(date.getTime() - day * DAY_MS));
}

const sessionKey = (week: number, index: number) => `${week}.${index}`;

const formatGoal = (session: PlanImportSession): string => {
  const parts: string[] = [];
  if (session.goalDistance) {
    parts.push(`${(session.goalDistance / 1000).toFixed(1)} km`);
  }
  if (session.goalDuration) {
    parts.push(`${Math.round(session.goalDuration / 60)} min`);
  }
  if (session.steps?.length) {
    parts.push(`${session.steps.length} steps`);
  }
  return parts.join(' · ');
};

interface PlanImportDialogProps {
  open: boolean;
  onClose: () => void;
}

export function PlanImportDialog({ open, onClose }: PlanImportDialogProps) {
  const [planImportId, setPlanImportId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PlanImportDraft | null>(null);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [startDate, setStartDate] = useState(() =>
    mondayOf(new Date(Date.now() + 7 * DAY_MS)),
  );
  const [athleteIds, setAthleteIds] = useState<Set<number>>(new Set());
  const fileInput = useRef<HTMLInputElement>(null);

  const upload = useUploadPlanImportMutation();
  const result = usePlanImportQuery(planImportId);
  const confirm = useConfirmPlanImportMutation();
  const { data: athletes = [] } = useGetMyCoachedAthletesQuery();

  const status = result.data?.status;
  const uploadFailed = result.data?.status === 'FAILED';

  // The draft enters local editable state once: further polls keep the edits
  useEffect(() => {
    if (result.data?.draft && !draft) {
      setDraft(result.data.draft);
    }
  }, [result.data?.draft, draft]);

  const reset = () => {
    setPlanImportId(null);
    setDraft(null);
    setSkipped(new Set());
    setAthleteIds(new Set());
    setStartDate(mondayOf(new Date(Date.now() + 7 * DAY_MS)));
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const onFile = (file: File | undefined) => {
    if (!file) return;
    upload.mutate(file, {
      onSuccess: (data) => setPlanImportId(data.planImportId),
      onError: () => toast.error(m.plan_import_upload_failed()),
    });
  };

  const updateSession = (
    weekIndex: number,
    sessionIndex: number,
    patch: Partial<PlanImportSession>,
  ) =>
    setDraft((current) =>
      current
        ? {
            weeks: current.weeks.map((week) =>
              week.weekIndex === weekIndex
                ? {
                    ...week,
                    sessions: week.sessions.map((session, s) =>
                      s === sessionIndex ? { ...session, ...patch } : session,
                    ),
                  }
                : week,
            ),
          }
        : current,
    );

  const toggleSkip = (key: string) =>
    setSkipped((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const toggleAthlete = (athleteId: number) =>
    setAthleteIds((current) => {
      const next = new Set(current);
      if (next.has(athleteId)) next.delete(athleteId);
      else next.add(athleteId);
      return next;
    });

  const sessionCount = useMemo(
    () =>
      draft
        ? draft.weeks.reduce(
            (total, week) =>
              total +
              week.sessions.filter(
                (_, index) => !skipped.has(sessionKey(week.weekIndex, index)),
              ).length,
            0,
          )
        : 0,
    [draft, skipped],
  );

  const onConfirm = () => {
    if (!draft || !planImportId) return;
    if (athleteIds.size === 0) {
      toast.error(m.plan_import_pick_athletes());
      return;
    }
    const scheduled: PlanImportDraft = {
      weeks: draft.weeks.map((week) => ({
        ...week,
        sessions: week.sessions.filter(
          (_, index) => !skipped.has(sessionKey(week.weekIndex, index)),
        ),
      })),
    };
    confirm.mutate(
      {
        planImportId,
        body: {
          startDate: mondayOf(new Date(`${startDate}T00:00:00Z`)),
          athleteIds: [...athleteIds],
          draft: scheduled,
          timeZone: deviceTimeZone() ?? undefined,
        },
      },
      {
        onSuccess: (data) => {
          toast.success(
            m.plan_import_scheduled({ count: data.eventIds.length }),
          );
          handleClose();
        },
        onError: () => toast.error(m.plan_import_schedule_failed()),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && handleClose()}>
      <DialogContent mobileFullscreen className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{m.plan_import_pdf_title()}</DialogTitle>
          <DialogDescription>{m.plan_import_description()}</DialogDescription>
        </DialogHeader>

        {!planImportId && (
          <div className="flex flex-col gap-4">
            <Input
              ref={fileInput}
              type="file"
              accept="application/pdf,.pdf"
              onChange={(event) => onFile(event.target.files?.[0])}
              disabled={upload.isPending}
            />
            <p className="text-sm text-muted-foreground">
              {m.plan_import_file_hint()}
            </p>
          </div>
        )}

        {planImportId && (status === 'PROCESSING' || !status) && (
          <div className="flex items-center gap-3 py-8 text-muted-foreground">
            <span className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent" />
            {m.plan_import_processing()}
          </div>
        )}

        {uploadFailed && (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-destructive">
              {m.plan_import_read_failed()}
            </p>
            <Button variant="outline" onClick={reset} className="self-start">
              {m.plan_import_try_another()}
            </Button>
          </div>
        )}

        {draft && status === 'READY' && (
          <div className="flex flex-col gap-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="plan-start">{m.plan_import_start_date()}</Label>
                <Input
                  id="plan-start"
                  type="date"
                  value={startDate}
                  onChange={(event) =>
                    setStartDate(
                      mondayOf(new Date(`${event.target.value}T00:00:00Z`)),
                    )
                  }
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>{m.plan_import_athletes()}</Label>
                <div className="flex max-h-28 flex-col gap-1 overflow-y-auto rounded-md border p-2">
                  {athletes.map((athlete) => (
                    <label
                      key={athlete.athleteId}
                      className="flex min-h-9 cursor-pointer items-center gap-2 text-sm"
                    >
                      <Checkbox
                        checked={athleteIds.has(athlete.athleteId)}
                        onCheckedChange={() => toggleAthlete(athlete.athleteId)}
                      />
                      {`${athlete.user?.firstName ?? ''} ${athlete.user?.lastName ?? ''}`.trim()}
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex max-h-[45vh] flex-col gap-4 overflow-y-auto pr-1">
              {draft.weeks.map((week) => (
                <div key={week.weekIndex} className="flex flex-col gap-2">
                  <Badge variant="secondary" className="self-start">
                    {week.label ??
                      m.plan_import_week({ n: week.weekIndex + 1 })}
                  </Badge>
                  {week.sessions.map((session, index) => {
                    const key = sessionKey(week.weekIndex, index);
                    const off = skipped.has(key);
                    return (
                      <div
                        key={key}
                        className={`flex flex-wrap items-center gap-2 rounded-md border p-2 ${off ? 'opacity-50' : ''}`}
                      >
                        <Checkbox
                          checked={!off}
                          onCheckedChange={() => toggleSkip(key)}
                          aria-label={m.plan_import_include_session()}
                        />
                        <Select
                          value={String(session.dayOfWeek)}
                          onValueChange={(value) =>
                            updateSession(week.weekIndex, index, {
                              dayOfWeek: Number(value),
                            })
                          }
                        >
                          <SelectTrigger className="w-24">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {[1, 2, 3, 4, 5, 6, 7].map((day) => (
                              <SelectItem key={day} value={String(day)}>
                                {weekDay(day)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Input
                          value={session.name}
                          onChange={(event) =>
                            updateSession(week.weekIndex, index, {
                              name: event.target.value,
                            })
                          }
                          className="min-w-40 flex-1"
                        />
                        {formatGoal(session) && (
                          <span className="text-xs text-muted-foreground">
                            {formatGoal(session)}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
              <Button variant="outline" onClick={handleClose}>
                {m.cancel()}
              </Button>
              <Button
                onClick={onConfirm}
                isLoading={confirm.isPending}
                disabled={sessionCount === 0}
              >
                {m.plan_import_schedule({ count: sessionCount })}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
