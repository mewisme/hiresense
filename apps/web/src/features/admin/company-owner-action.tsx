'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@hiresense/ui/components/button';
import { Card, CardContent, CardHeader, CardTitle } from '@hiresense/ui/components/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@hiresense/ui/components/dialog';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldTitle,
} from '@hiresense/ui/components/field';
import { Input } from '@hiresense/ui/components/input';
import { RadioGroup, RadioGroupItem } from '@hiresense/ui/components/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@hiresense/ui/components/select';
import { Textarea } from '@hiresense/ui/components/textarea';
import { PagePagination } from '@/components/reui/page-pagination';
import type { AdminCompanyDetail, AdminPage } from '@/features/admin/types';
import { ApiError, apiRequest, getUserFacingError } from '@/lib/api-client';

interface EligibleRecruiter {
  id: string;
  email: string;
  fullName: string | null;
}

type PreviousOwnerAction = 'KEEP_AS_RECRUITER' | 'REMOVE_COMPANY_ACCESS';

function recruiterLabel(recruiter: EligibleRecruiter): string {
  return recruiter.fullName ? `${recruiter.fullName} · ${recruiter.email}` : recruiter.email;
}

export function CompanyOwnerAction({
  company,
  onChanged,
}: {
  company: AdminCompanyDetail;
  onChanged: () => void;
}) {
  const t = useTranslations('admin.owner');
  const id = useId();
  const [open, setOpen] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [recruiterState, setRecruiterState] = useState<{
    key: string;
    result: AdminPage<EligibleRecruiter> | null;
    error: string | null;
  } | null>(null);
  const [selected, setSelected] = useState<EligibleRecruiter | null>(null);
  const [choice, setChoice] = useState<{
    companyId: string;
    targetId: string;
    ownersKey: string;
    action: PreviousOwnerAction;
  } | null>(null);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  // A conflict must receive a fresh parent response, even if its owner set is unchanged.
  const [staleCompany, setStaleCompany] = useState<AdminCompanyDetail | null>(null);
  const currentCompany = useRef(company);

  const owners = company.memberships.filter(
    (membership) => membership.role === 'OWNER' && membership.status === 'ACTIVE',
  );
  const ownersKey = JSON.stringify(owners.map((membership) => membership.user.id).sort());
  const outgoingOwners = owners.filter((membership) => membership.user.id !== selected?.id);
  const waitingForSnapshot = staleCompany !== null && staleCompany === company;
  const soleOwnerSelected = owners.length === 1 && owners[0]?.user.id === selected?.id;
  const action =
    choice &&
    choice.companyId === company.id &&
    choice.targetId === selected?.id &&
    choice.ownersKey === ownersKey
      ? choice.action
      : null;
  const trimmedReason = reason.trim();
  const canSubmit = Boolean(
    selected &&
    !soleOwnerSelected &&
    !company.deletedAt &&
    !waitingForSnapshot &&
    !pending &&
    trimmedReason.length >= 3 &&
    trimmedReason.length <= 500 &&
    (outgoingOwners.length === 0 || action),
  );
  const requestKey = `${page}\u0000${query}\u0000${reloadKey}`;
  const activeRecruiterState = recruiterState?.key === requestKey ? recruiterState : null;
  const loadingRecruiters = open && !company.deletedAt && activeRecruiterState === null;
  const recruiters = activeRecruiterState?.result ?? null;
  const recruiterError = activeRecruiterState?.error ?? null;
  const options = recruiters?.items ?? [];
  const optionLabels = Object.fromEntries(options.map((item) => [item.id, recruiterLabel(item)]));
  if (selected) optionLabels[selected.id] = recruiterLabel(selected);

  useEffect(() => {
    currentCompany.current = company;
  }, [company]);

  useEffect(() => {
    if (!open || company.deletedAt) return;
    let cancelled = false;
    async function loadRecruiters() {
      try {
        const params = new URLSearchParams({ page: String(page), limit: '20' });
        if (query) params.set('q', query);
        const result = await apiRequest<AdminPage<EligibleRecruiter>>(
          `/api/admin/recruiters?${params.toString()}`,
        );
        if (!cancelled) setRecruiterState({ key: requestKey, result, error: null });
      } catch (loadError) {
        if (!cancelled) {
          setRecruiterState({
            key: requestKey,
            result: null,
            error: getUserFacingError(loadError, t('loadRecruitersError')),
          });
        }
      }
    }
    void loadRecruiters();
    return () => {
      cancelled = true;
    };
  }, [open, company.deletedAt, page, query, requestKey, t]);

  function resetDialog() {
    setSelected(null);
    setChoice(null);
    setReason('');
    setSearchInput('');
    setQuery('');
    setPage(1);
    setRecruiterState(null);
    setError(null);
  }

  async function submit() {
    if (!canSubmit || !selected) return;
    const assigning = owners.length === 0;
    setPending(true);
    setError(null);
    setSuccess(null);
    try {
      await apiRequest(`/api/admin/companies/${company.id}/owner`, {
        method: 'PATCH',
        body: JSON.stringify({
          newOwnerUserId: selected.id,
          expectedOwnerUserIds: owners.map((membership) => membership.user.id),
          ...(assigning ? {} : { previousOwnerAction: action }),
          confirmation: assigning ? 'ASSIGN_OWNER' : 'TRANSFER_OWNER',
          reason: trimmedReason,
        }),
      });
      setOpen(false);
      resetDialog();
      setSuccess(t(assigning ? 'successAssign' : 'successTransfer'));
      onChanged();
    } catch (submitError) {
      setError(getUserFacingError(submitError, t('submitError')));
      if (submitError instanceof ApiError && submitError.status === 409) {
        setStaleCompany(currentCompany.current);
        setChoice(null);
        onChanged();
      } else if (
        submitError instanceof ApiError &&
        submitError.messages.some(
          (message) =>
            message === 'New owner must be an active recruiter' || message === 'User not found',
        )
      ) {
        setSelected(null);
        setChoice(null);
        setError(getUserFacingError(submitError, t('recruiterUnavailable')));
        setReloadKey((value) => value + 1);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label={t('currentOwners')}>
      <div className="flex flex-col gap-1">
        <h3 className="text-sm font-medium">{t('currentOwners')}</h3>
        {owners.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('unassigned')}</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {owners.map((membership) => (
              <li key={membership.id} className="break-all">
                {membership.user.email}
              </li>
            ))}
          </ul>
        )}
      </div>
      {success ? (
        <p role="status" className="text-sm text-muted-foreground">
          {success}
        </p>
      ) : null}
      {!company.deletedAt ? (
        <Dialog
          open={open}
          onOpenChange={(nextOpen) => {
            if (pending) return;
            setOpen(nextOpen);
            if (!nextOpen) resetDialog();
            else setSuccess(null);
          }}
        >
          <DialogTrigger render={<Button variant="outline" size="sm" />}>
            {t(owners.length === 0 ? 'assignOwner' : 'transferOwner')}
          </DialogTrigger>
          <DialogContent
            className="max-h-[calc(100dvh-2rem)] min-w-0 grid-cols-[minmax(0,1fr)] overflow-y-auto overscroll-contain sm:max-w-xl"
            showCloseButton={!pending}
            closeLabel={t('cancel')}
          >
            <DialogHeader>
              <DialogTitle>
                {t(owners.length === 0 ? 'dialogAssignTitle' : 'dialogTransferTitle')}
              </DialogTitle>
              <DialogDescription>{t('dialogDescription')}</DialogDescription>
            </DialogHeader>
            <p className="min-w-0 break-words text-sm">
              <span className="font-medium">{t('companyLabel')}: </span>
              {company.name}
            </p>
            <form
              className="flex min-w-0 flex-col gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (pending) return;
                setPage(1);
                setQuery(searchInput.trim());
                setReloadKey((value) => value + 1);
              }}
            >
              <Field>
                <FieldLabel htmlFor={`${id}-search`}>{t('searchLabel')}</FieldLabel>
                <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
                  <Input
                    id={`${id}-search`}
                    value={searchInput}
                    onChange={(event) => setSearchInput(event.target.value)}
                    placeholder={t('searchPlaceholder')}
                    maxLength={100}
                    disabled={pending}
                    className="min-w-0 flex-1"
                  />
                  <Button type="submit" variant="outline" disabled={pending}>
                    {t('search')}
                  </Button>
                </div>
              </Field>
            </form>
            <Field>
              <FieldLabel htmlFor={`${id}-recruiter`}>{t('recruiterLabel')}</FieldLabel>
              <Select
                value={selected?.id ?? null}
                items={optionLabels}
                disabled={pending || loadingRecruiters || Boolean(recruiterError)}
                onValueChange={(value) => {
                  const next = options.find((item) => item.id === value);
                  if (next && next.id !== selected?.id) {
                    setSelected(next);
                    setChoice(null);
                  }
                }}
              >
                <SelectTrigger id={`${id}-recruiter`} className="w-full min-w-0">
                  <SelectValue className="min-w-0 truncate" placeholder={t('selectRecruiter')}>
                    {() => (selected ? recruiterLabel(selected) : t('selectRecruiter'))}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent className="max-w-[calc(100vw-3rem)]">
                  {options.map((recruiter) => (
                    <SelectItem
                      key={recruiter.id}
                      value={recruiter.id}
                      disabled={owners.length === 1 && owners[0]?.user.id === recruiter.id}
                      className="break-all whitespace-normal"
                    >
                      {recruiterLabel(recruiter)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {loadingRecruiters ? (
                <p role="status" className="text-sm text-muted-foreground">
                  {t('loadingRecruiters')}
                </p>
              ) : null}
              {recruiterError ? (
                <p role="alert" className="text-sm text-destructive">
                  {recruiterError}
                </p>
              ) : null}
              {!loadingRecruiters && !recruiterError && recruiters?.items.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('noRecruiters')}</p>
              ) : null}
              {selected ? (
                <p className="break-all text-sm text-muted-foreground">
                  {t('selectedRecruiter')}: {recruiterLabel(selected)}
                </p>
              ) : null}
            </Field>
            {recruiters ? (
              <PagePagination
                page={page}
                totalPages={recruiters.pagination.totalPages}
                disabled={pending || loadingRecruiters}
                onPageChange={setPage}
              />
            ) : null}
            {owners.length > 0 && outgoingOwners.length > 0 ? (
              <div className="flex min-w-0 flex-col gap-3">
                <div className="flex flex-col gap-1 text-sm">
                  <p className="font-medium">{t('outgoingOwners')}</p>
                  <ul className="flex list-inside list-disc flex-col gap-1">
                    {outgoingOwners.map((membership) => (
                      <li key={membership.id} className="break-all">
                        {membership.user.email}
                      </li>
                    ))}
                  </ul>
                </div>
                <Field>
                  <FieldLabel id={`${id}-action-label`}>{t('previousOwnerAction')}</FieldLabel>
                  <RadioGroup
                    value={action ?? ''}
                    disabled={pending || !selected || waitingForSnapshot}
                    aria-labelledby={`${id}-action-label`}
                    aria-describedby={`${id}-action-scope`}
                    onValueChange={(value) => {
                      if (
                        !selected ||
                        (value !== 'KEEP_AS_RECRUITER' && value !== 'REMOVE_COMPANY_ACCESS')
                      )
                        return;
                      setChoice({
                        companyId: company.id,
                        targetId: selected.id,
                        ownersKey,
                        action: value,
                      });
                    }}
                  >
                    <FieldLabel htmlFor={`${id}-keep`}>
                      <Field orientation="horizontal">
                        <RadioGroupItem
                          id={`${id}-keep`}
                          value="KEEP_AS_RECRUITER"
                          aria-labelledby={`${id}-keep-label`}
                          aria-describedby={`${id}-keep-description`}
                        />
                        <FieldContent>
                          <FieldTitle id={`${id}-keep-label`}>{t('keepRecruiter')}</FieldTitle>
                          <FieldDescription id={`${id}-keep-description`}>
                            {t('keepRecruiterDescription')}
                          </FieldDescription>
                        </FieldContent>
                      </Field>
                    </FieldLabel>
                    <FieldLabel htmlFor={`${id}-remove`}>
                      <Field orientation="horizontal">
                        <RadioGroupItem
                          id={`${id}-remove`}
                          value="REMOVE_COMPANY_ACCESS"
                          aria-labelledby={`${id}-remove-label`}
                          aria-describedby={`${id}-remove-description`}
                        />
                        <FieldContent>
                          <FieldTitle id={`${id}-remove-label`}>{t('removeAccess')}</FieldTitle>
                          <FieldDescription id={`${id}-remove-description`}>
                            {t('removeAccessDescription')}
                          </FieldDescription>
                        </FieldContent>
                      </Field>
                    </FieldLabel>
                  </RadioGroup>
                  <FieldDescription id={`${id}-action-scope`}>
                    {t('actionScopeNotice')}
                  </FieldDescription>
                </Field>
              </div>
            ) : null}
            <Field>
              <FieldLabel htmlFor={`${id}-reason`}>{t('reason')}</FieldLabel>
              <Textarea
                id={`${id}-reason`}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder={t('reasonPlaceholder')}
                maxLength={500}
                disabled={pending}
                aria-describedby={`${id}-reason-hint`}
              />
              <FieldDescription id={`${id}-reason-hint`}>{t('reasonHint')}</FieldDescription>
            </Field>
            {selected ? (
              <Card size="sm" className="min-w-0" aria-label={t('confirmSummary')}>
                <CardHeader>
                  <CardTitle>{t('confirmSummary')}</CardTitle>
                </CardHeader>
                <CardContent>
                  <dl className="flex flex-col gap-2 text-sm">
                    <div>
                      <dt className="text-muted-foreground">{t('companyLabel')}</dt>
                      <dd className="break-words">{company.name}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">{t('newOwnerLabel')}</dt>
                      <dd className="break-all">{recruiterLabel(selected)}</dd>
                    </div>
                    {outgoingOwners.length > 0 ? (
                      <div>
                        <dt className="text-muted-foreground">{t('previousOwnerAction')}</dt>
                        <dd>
                          {action
                            ? t(action === 'KEEP_AS_RECRUITER' ? 'keepRecruiter' : 'removeAccess')
                            : t('previousOwnerAction')}
                        </dd>
                      </div>
                    ) : null}
                    <div>
                      <dt className="text-muted-foreground">{t('reason')}</dt>
                      <dd className="whitespace-pre-wrap break-words">
                        {trimmedReason || t('reasonHint')}
                      </dd>
                    </div>
                  </dl>
                </CardContent>
              </Card>
            ) : null}
            {waitingForSnapshot ? (
              <div role="status" className="flex flex-col gap-1 text-sm text-muted-foreground">
                <p>{t('conflictNotice')}</p>
                <p>{t('refreshingSnapshot')}</p>
              </div>
            ) : null}
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  setOpen(false);
                  resetDialog();
                }}
              >
                {t('cancel')}
              </Button>
              <Button type="button" disabled={!canSubmit} onClick={() => void submit()}>
                {t(
                  pending
                    ? 'saving'
                    : owners.length === 0
                      ? 'confirmAssignment'
                      : 'confirmTransfer',
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </section>
  );
}
