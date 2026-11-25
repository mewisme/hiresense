'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { RecruiterApplicationsResponse } from '@hiresense/types';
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
import { Card, CardContent } from '@hiresense/ui/components/card';
import { Field, FieldLabel } from '@hiresense/ui/components/field';
import { Textarea } from '@hiresense/ui/components/textarea';
import { toast } from '@hiresense/ui/components/toast';
import { Badge } from '@/components/reui/badge';
import {
  Kanban,
  KanbanBoard,
  KanbanColumn,
  KanbanColumnContent,
  KanbanItem,
  KanbanItemHandle,
  KanbanOverlay,
  type KanbanMoveEvent,
} from '@/components/reui/kanban';
import type { RecruitmentStageOption } from '@/features/recruiter/types';
import { canMove, RECRUITER_STAGE_TRANSITIONS } from '@/features/recruiter/stage-transitions';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { apiRequest, getUserFacingError } from '@/lib/api-client';

type Item = RecruiterApplicationsResponse['items'][number];
type Columns = Record<string, Item[]>;

// The API requires a rejection reason of at least this length (applications.service.ts).
const MIN_REJECTION_NOTE_LENGTH = 10;
const MAX_REJECTION_NOTE_LENGTH = 2000;

function groupByStage(items: Item[], stages: RecruitmentStageOption[]): Columns {
  const columns: Columns = {};
  for (const stage of stages) columns[stage.id] = [];
  for (const item of items) columns[item.currentStage.id]?.push(item);
  return columns;
}

function BoardCard({ item }: { item: Item }) {
  const t = useTranslations('recruiter');
  const format = useAppFormatters();
  return (
    <Card size="sm">
      <CardContent className="flex flex-col gap-1.5">
        <Link
          href={`/recruiter/companies/${item.company.id}/applications/${item.id}`}
          className="truncate text-sm font-medium hover:underline"
          draggable={false}
        >
          {item.candidate.fullName}
        </Link>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span className="tabular-nums">{format.date(item.appliedAt)}</span>
          {item.viewedAt === null ? <Badge variant="info-light">{t('unseen')}</Badge> : null}
        </div>
        {item.nextInterview ? (
          <div className="text-xs text-muted-foreground">
            {t('boardNextInterview', { date: format.dateTime(item.nextInterview.startsAt) })}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

/**
 * Kanban pipeline. Moves are applied by this component (Kanban `onMove` mode): a drop is
 * ignored unless `canMove` allows it, so a disallowed move never reaches the API. The server
 * re-validates every change (including REVIEWER read-only access); failures roll back.
 */
export function ApplicantsBoard({
  items,
  stages,
  onMoved,
}: {
  items: Item[];
  stages: RecruitmentStageOption[];
  onMoved: () => void;
}) {
  const t = useTranslations('recruiter');
  const labels = useDomainLabels();
  const [columns, setColumns] = useState<Columns>(() => groupByStage(items, stages));
  const [dragFrom, setDragFrom] = useState<string | null>(null);
  const [pendingReject, setPendingReject] = useState<{
    item: Item;
    stage: RecruitmentStageOption;
  } | null>(null);
  const [note, setNote] = useState('');

  const stageById = new Map(stages.map((stage) => [stage.id, stage]));
  const noteValid = note.trim().length >= MIN_REJECTION_NOTE_LENGTH;

  async function applyMove(item: Item, toStage: RecruitmentStageOption, rejectionNote?: string) {
    const fromId = item.currentStage.id;
    const previous = columns;
    const moved: Item = {
      ...item,
      currentStage: { id: toStage.id, code: toStage.code, name: toStage.name },
    };
    setColumns({
      ...columns,
      [fromId]: columns[fromId].filter((entry) => entry.id !== item.id),
      [toStage.id]: [...columns[toStage.id], moved],
    });
    try {
      await apiRequest(`/api/companies/${item.company.id}/applications/${item.id}/stage`, {
        method: 'PATCH',
        body: JSON.stringify({
          stageId: toStage.id,
          ...(rejectionNote ? { note: rejectionNote } : {}),
        }),
      });
      toast.add({
        type: 'success',
        title: t('stageMoved', { stage: labels.recruitmentStage(toStage.code, toStage.name) }),
      });
      onMoved();
    } catch (error) {
      setColumns(previous);
      toast.add({ type: 'error', title: getUserFacingError(error, t('stageMoveError')) });
    }
  }

  function handleMove({ activeContainer, activeIndex, overContainer }: KanbanMoveEvent) {
    if (activeContainer === overContainer) return;
    const item = columns[activeContainer]?.[activeIndex];
    const from = stageById.get(activeContainer);
    const to = stageById.get(overContainer);
    if (!item || !from || !to || !canMove(from.code, to.code)) return;
    if (to.code === 'REJECTED') {
      setNote('');
      setPendingReject({ item, stage: to });
      return;
    }
    void applyMove(item, to);
  }

  const dragSource = dragFrom ? stageById.get(dragFrom) : undefined;

  return (
    <>
      <Kanban
        value={columns}
        onValueChange={setColumns}
        getItemValue={(item: Item) => item.id}
        onMove={handleMove}
        onDragStart={(event) => {
          const id = String(event.active.id);
          setDragFrom(
            Object.keys(columns).find((key) => columns[key].some((item) => item.id === id)) ?? null,
          );
        }}
        onDragEnd={() => setDragFrom(null)}
        onDragCancel={() => setDragFrom(null)}
      >
        <KanbanBoard className="flex gap-4 overflow-x-auto pb-2 sm:grid-cols-none">
          {stages.map((stage) => {
            const blocked =
              dragSource !== undefined &&
              stage.id !== dragSource.id &&
              !canMove(dragSource.code, stage.code);
            return (
              <KanbanColumn
                key={stage.id}
                value={stage.id}
                disabled={blocked}
                className="w-72 shrink-0 gap-3 rounded-lg bg-muted/50 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium">
                    {labels.recruitmentStage(stage.code, stage.name)}
                  </span>
                  <Badge variant="outline" className="tabular-nums">
                    {columns[stage.id].length}
                  </Badge>
                </div>
                <KanbanColumnContent value={stage.id} className="min-h-16">
                  {columns[stage.id].map((item) => (
                    <KanbanItem
                      key={item.id}
                      value={item.id}
                      disabled={(RECRUITER_STAGE_TRANSITIONS[stage.code]?.length ?? 0) === 0}
                    >
                      <KanbanItemHandle>
                        <BoardCard item={item} />
                      </KanbanItemHandle>
                    </KanbanItem>
                  ))}
                </KanbanColumnContent>
              </KanbanColumn>
            );
          })}
        </KanbanBoard>
        <KanbanOverlay>
          {({ value }) => {
            const item = Object.values(columns)
              .flat()
              .find((entry) => entry.id === value);
            return item ? <BoardCard item={item} /> : null;
          }}
        </KanbanOverlay>
      </Kanban>
      <AlertDialog
        open={pendingReject !== null}
        onOpenChange={(open) => {
          if (!open) setPendingReject(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('rejectNoteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingReject?.item.candidate.fullName}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Field>
            <FieldLabel htmlFor="board-reject-note">{t('rejectNoteLabel')}</FieldLabel>
            <Textarea
              id="board-reject-note"
              value={note}
              rows={4}
              maxLength={MAX_REJECTION_NOTE_LENGTH}
              aria-invalid={note.length > 0 && !noteValid}
              onChange={(event) => setNote(event.target.value)}
            />
          </Field>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('rejectCancel')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={!noteValid}
              onClick={() => {
                if (!pendingReject) return;
                const { item, stage } = pendingReject;
                setPendingReject(null);
                void applyMove(item, stage, note.trim());
              }}
            >
              {t('rejectConfirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
