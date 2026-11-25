'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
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
import { RowActionsMenu } from '@/features/admin/row-actions-menu';
import { Textarea } from '@hiresense/ui/components/textarea';
import type { AdminAiRunItem } from '@/features/admin/types';
import { apiRequest } from '@/lib/api-client';

const MIN_REASON = 3;
const MAX_REASON = 500;

export function AiRunRetryAction({
  item,
  onChanged,
}: {
  item: AdminAiRunItem;
  onChanged: () => void;
}) {
  const t = useTranslations('admin');
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (item.status !== 'FAILED') return null;

  const trimmed = reason.trim();
  const valid = trimmed.length >= MIN_REASON && trimmed.length <= MAX_REASON;

  async function submit() {
    setPending(true);
    setError(null);
    try {
      await apiRequest(`/api/admin/ai-runs/${item.type}/${item.id}/retry`, {
        method: 'POST',
        body: JSON.stringify({ reason: trimmed }),
      });
      setOpen(false);
      setReason('');
      onChanged();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : t('aiRunRetryError'));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <RowActionsMenu
        actions={[{ key: 'retry', label: t('aiRunRetry'), onSelect: () => setOpen(true) }]}
      />
      <AlertDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) {
            setReason('');
            setError(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('aiRunRetryTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('aiRunRetryDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <Textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={t('aiRunRetryReasonPlaceholder')}
            maxLength={MAX_REASON}
            disabled={pending}
            aria-label={t('aiRunRetryReasonLabel')}
          />
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending || !valid}
              onClick={(event) => {
                event.preventDefault();
                void submit();
              }}
            >
              {pending ? t('aiRunRetrying') : t('aiRunRetryConfirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
