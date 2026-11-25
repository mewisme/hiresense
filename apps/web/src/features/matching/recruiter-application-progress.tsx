'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, CircleX } from 'lucide-react';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { Field, FieldLabel } from '@hiresense/ui/components/field';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@hiresense/ui/components/select';
import { Spinner } from '@hiresense/ui/components/spinner';
import { Textarea } from '@hiresense/ui/components/textarea';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@hiresense/ui/components/alert-dialog';
import { Badge } from '@/components/reui/badge';
import {
  Stepper,
  StepperIndicator,
  StepperItem,
  StepperNav,
  StepperSeparator,
  StepperTitle,
} from '@/components/reui/stepper';
import { ApplicationActivityTimeline } from '@/features/interviews/application-activity-timeline';
import { RecruiterInterviewPanel } from '@/features/interviews/interview-panels';
import type { RecruitmentStageOption } from '@/features/recruiter/types';
import { useDomainLabels } from '@/i18n/use-domain-labels';

const OFF_PATH_STAGES = ['REJECTED', 'WITHDRAWN'];

const MIN_REJECTION_REASON_LENGTH = 10;
const MAX_REJECTION_REASON_LENGTH = 2000;

/** Stage path (vertical stepper) and the control that moves the application to the next stage. */
export function RecruiterStageCard({
  stages,
  currentStage,
  allowedStages,
  selectedStageId,
  onSelectStage,
  onChangeStage,
  rejectionReason,
  onRejectionReasonChange,
  changingStage,
}: {
  stages: RecruitmentStageOption[];
  currentStage: { id: string; code: string; name: string; isTerminal?: boolean };
  allowedStages: RecruitmentStageOption[];
  selectedStageId: string;
  onSelectStage: (stageId: string) => void;
  onChangeStage: () => void;
  rejectionReason: string;
  onRejectionReasonChange: (value: string) => void;
  changingStage: boolean;
}) {
  const t = useTranslations('matching');
  const labels = useDomainLabels();
  const path = [...stages]
    .filter((stage) => !OFF_PATH_STAGES.includes(stage.code))
    .sort((a, b) => a.ordinal - b.ordinal);
  const currentIndex = path.findIndex((stage) => stage.code === currentStage.code);
  const offPath = currentIndex === -1;
  const [confirmReject, setConfirmReject] = useState(false);
  const rejecting =
    allowedStages.find((stage) => stage.id === selectedStageId)?.code === 'REJECTED';
  const reasonValid = rejectionReason.trim().length >= MIN_REJECTION_REASON_LENGTH;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('applicationProgressTitle')}</CardTitle>
        <CardDescription>{t('applicationProgressDescription')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {offPath ? (
          <Badge variant="destructive-light" className="w-fit">
            <CircleX />
            {labels.recruitmentStage(currentStage.code, currentStage.name)}
          </Badge>
        ) : null}
        {path.length > 0 ? (
          <Stepper orientation="vertical" value={offPath ? 0 : currentIndex + 1}>
            <StepperNav aria-label={t('applicationProgressTitle')}>
              {path.map((stage, index) => (
                <StepperItem key={stage.id} step={index + 1} className="items-start">
                  <div className="flex items-center gap-3">
                    <StepperIndicator className="size-7 data-[state=active]:ring-4 data-[state=active]:ring-primary/20">
                      <span className="group-data-[state=completed]/step:hidden">{index + 1}</span>
                      <Check className="hidden size-3.5 group-data-[state=completed]/step:block" />
                    </StepperIndicator>
                    <StepperTitle className="text-sm text-muted-foreground group-data-[state=active]/step:text-foreground group-data-[state=completed]/step:text-foreground">
                      {labels.recruitmentStage(stage.code, stage.name)}
                    </StepperTitle>
                  </div>
                  {index < path.length - 1 ? (
                    <StepperSeparator className="ml-3 group-data-[state=completed]/step:bg-primary" />
                  ) : null}
                </StepperItem>
              ))}
            </StepperNav>
          </Stepper>
        ) : null}
        {allowedStages.length > 0 ? (
          <div className="flex flex-col gap-3">
            <Field>
              <FieldLabel htmlFor="nextStage">{t('nextStage')}</FieldLabel>
              <Select
                value={selectedStageId}
                onValueChange={(value) => {
                  if (value != null) onSelectStage(value);
                }}
              >
                <SelectTrigger id="nextStage" className="w-full">
                  <SelectValue>
                    {(value) => {
                      const selected = allowedStages.find((stage) => stage.id === value);
                      return selected
                        ? labels.recruitmentStage(selected.code, selected.name)
                        : t('selectStage');
                    }}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {allowedStages.map((stage) => (
                    <SelectItem key={stage.id} value={stage.id}>
                      {labels.recruitmentStage(stage.code, stage.name)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {rejecting ? (
              <Field>
                <FieldLabel htmlFor="rejectionReason">{t('rejectionReasonLabel')}</FieldLabel>
                <Textarea
                  id="rejectionReason"
                  value={rejectionReason}
                  maxLength={MAX_REJECTION_REASON_LENGTH}
                  rows={4}
                  placeholder={t('rejectionReasonPlaceholder')}
                  aria-invalid={rejectionReason.length > 0 && !reasonValid}
                  onChange={(event) => onRejectionReasonChange(event.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  {t('rejectionReasonHelp', { min: MIN_REJECTION_REASON_LENGTH })}
                </p>
              </Field>
            ) : null}
            <Button
              variant={rejecting ? 'destructive' : 'default'}
              disabled={changingStage || !selectedStageId || (rejecting && !reasonValid)}
              onClick={() => (rejecting ? setConfirmReject(true) : onChangeStage())}
            >
              {changingStage ? (
                <>
                  <Spinner />
                  {t('updating')}
                </>
              ) : (
                t(rejecting ? 'rejectApplication' : 'updateStage')
              )}
            </Button>
          </div>
        ) : null}
        <AlertDialog open={confirmReject} onOpenChange={setConfirmReject}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t('rejectConfirmTitle')}</AlertDialogTitle>
              <AlertDialogDescription>{t('rejectConfirmDescription')}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('cancelAction')}</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                onClick={() => {
                  setConfirmReject(false);
                  onChangeStage();
                }}
              >
                {t('rejectApplication')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardContent>
    </Card>
  );
}

/** Activity timeline (main column). */
export function RecruiterActivityCard({
  companyId,
  applicationId,
  refreshToken,
}: {
  companyId: string;
  applicationId: string;
  refreshToken: number;
}) {
  const t = useTranslations('matching');
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('activityTitle')}</CardTitle>
      </CardHeader>
      <CardContent>
        <ApplicationActivityTimeline
          embedded
          refreshToken={refreshToken}
          endpoint={`/api/companies/${companyId}/applications/${applicationId}/activity`}
        />
      </CardContent>
    </Card>
  );
}

/** Interviews (aside). */
export function RecruiterInterviewsCard({
  companyId,
  applicationId,
  canManage,
  refreshToken,
  onUpdated,
}: {
  companyId: string;
  applicationId: string;
  canManage: boolean;
  refreshToken: number;
  onUpdated: () => void;
}) {
  const t = useTranslations('matching');
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('interviewsTitle')}</CardTitle>
      </CardHeader>
      <CardContent>
        <RecruiterInterviewPanel
          embedded
          companyId={companyId}
          applicationId={applicationId}
          canManage={canManage}
          refreshToken={refreshToken}
          onUpdated={onUpdated}
        />
      </CardContent>
    </Card>
  );
}
