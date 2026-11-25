'use client';

import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@hiresense/ui/components/button';
import { Item } from '@hiresense/ui/components/item';
import { Field, FieldGroup, FieldLabel } from '@hiresense/ui/components/field';
import { Input } from '@hiresense/ui/components/input';
import { NativeSelect, NativeSelectOption } from '@hiresense/ui/components/native-select';
import { Spinner } from '@hiresense/ui/components/spinner';
import { Textarea } from '@hiresense/ui/components/textarea';
import { toast } from '@hiresense/ui/components/toast';
import { PhoneInput } from '@/components/reui/phone-input';
import { apiRequest, getUserFacingError } from '@/lib/api-client';
import {
  buildCorrection,
  newAdditionalDraft,
  newCertificationDraft,
  newLanguageDraft,
  newProjectDraft,
  toDraft,
  type ProfileDraft,
} from './resume-profile-draft';
import type { CandidateResumeProfileView, ResumeProfile } from './types';

const CEFR_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'NATIVE'] as const;
const ADDITIONAL_CODES = [
  'awards',
  'publications',
  'volunteering',
  'memberships',
  'extracurriculars',
  'interests',
  'references',
  'other',
] as const;

function TextField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input id={id} value={value} onChange={(event) => onChange(event.target.value)} />
    </Field>
  );
}

function AreaField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Textarea id={id} value={value} onChange={(event) => onChange(event.target.value)} />
    </Field>
  );
}

function StringList({
  label,
  values,
  onChange,
  type = 'text',
}: {
  label: string;
  values: string[];
  onChange: (values: string[]) => void;
  type?: 'text' | 'tel';
}) {
  const t = useTranslations('resumeProfile');
  const baseId = useId();
  function updateValue(index: number, value: string) {
    onChange(values.map((item, i) => (i === index ? value : item)));
  }

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-medium">{label}</legend>
      {values.map((value, index) => (
        <div key={index} className="flex items-center gap-2">
          {type === 'tel' ? (
            <PhoneInput
              id={`${baseId}-${index}`}
              aria-label={`${label} ${index + 1}`}
              value={value}
              onChange={(phone) => updateValue(index, phone ?? '')}
              className="min-w-0 flex-1"
            />
          ) : (
            <Input
              id={`${baseId}-${index}`}
              aria-label={`${label} ${index + 1}`}
              value={value}
              onChange={(event) => updateValue(index, event.target.value)}
            />
          )}
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={t('remove')}
            onClick={() => onChange(values.filter((_, i) => i !== index))}
          >
            <Trash2 />
          </Button>
        </div>
      ))}
      <Button type="button" size="sm" variant="outline" onClick={() => onChange([...values, ''])}>
        <Plus />
        {t('add')}
      </Button>
    </fieldset>
  );
}

function RowCard({ onRemove, children }: { onRemove: () => void; children: React.ReactNode }) {
  const t = useTranslations('resumeProfile');
  return (
    <Item variant="outline" className="flex-col items-stretch gap-3">
      <div className="flex justify-end">
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={t('remove')}
          onClick={onRemove}
        >
          <Trash2 />
        </Button>
      </div>
      {children}
    </Item>
  );
}

function SectionBlock({
  title,
  onAdd,
  children,
}: {
  title: string;
  onAdd?: () => void;
  children: React.ReactNode;
}) {
  const t = useTranslations('resumeProfile');
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        {onAdd ? (
          <Button type="button" size="sm" variant="outline" onClick={onAdd}>
            <Plus />
            {t('add')}
          </Button>
        ) : null}
      </div>
      {children}
    </section>
  );
}

function replaceAt<T>(items: T[], index: number, patch: Partial<T>): T[] {
  return items.map((item, i) => (i === index ? { ...item, ...patch } : item));
}

export function ResumeProfileEditor({
  resumeId,
  versionId,
  profile,
  onSaved,
  onCancel,
}: {
  resumeId: string;
  versionId: string;
  profile: ResumeProfile;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations('resumeProfile');
  const tCommon = useTranslations('common');
  const [draft, setDraft] = useState<ProfileDraft>(() => toDraft(profile));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const correction = buildCorrection(profile, draft);
  const hasChanges = Object.keys(correction).length > 0;

  function patch(next: Partial<ProfileDraft>) {
    setDraft((current) => ({ ...current, ...next }));
  }

  async function save() {
    if (!hasChanges) return;
    setSaving(true);
    setError(null);
    try {
      await apiRequest<CandidateResumeProfileView>(
        `/api/resumes/${resumeId}/versions/${versionId}/profile/corrections`,
        { method: 'PUT', body: JSON.stringify(correction) },
      );
      toast.add({ type: 'success', title: t('savedToast') });
      onSaved();
    } catch (saveError) {
      setError(getUserFacingError(saveError, t('saveError')));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <p role="note" className="text-sm text-muted-foreground">
        {t('editorLockedNote')}
      </p>

      <SectionBlock title={t('contactTitle')}>
        <FieldGroup>
          <TextField
            label={t('fullName')}
            value={draft.fullName}
            onChange={(fullName) => patch({ fullName })}
          />
          <TextField
            label={t('headline')}
            value={draft.headline}
            onChange={(headline) => patch({ headline })}
          />
          <TextField
            label={t('address')}
            value={draft.address}
            onChange={(address) => patch({ address })}
          />
          <StringList
            label={t('emails')}
            values={draft.emails}
            onChange={(emails) => patch({ emails })}
          />
          <StringList
            label={t('phones')}
            type="tel"
            values={draft.phones}
            onChange={(phones) => patch({ phones })}
          />
          <StringList
            label={t('links')}
            values={draft.links}
            onChange={(links) => patch({ links })}
          />
        </FieldGroup>
      </SectionBlock>

      <SectionBlock title={t('sensitiveTitle')}>
        <FieldGroup>
          <TextField
            label={t('dateOfBirth')}
            value={draft.dateOfBirth}
            onChange={(dateOfBirth) => patch({ dateOfBirth })}
          />
          <TextField
            label={t('gender')}
            value={draft.gender}
            onChange={(gender) => patch({ gender })}
          />
          <TextField
            label={t('maritalStatus')}
            value={draft.maritalStatus}
            onChange={(maritalStatus) => patch({ maritalStatus })}
          />
          <TextField
            label={t('nationality')}
            value={draft.nationality}
            onChange={(nationality) => patch({ nationality })}
          />
        </FieldGroup>
      </SectionBlock>

      <SectionBlock title={t('summaryTitle')}>
        <FieldGroup>
          <TextField
            label={t('summaryHeading')}
            value={draft.summaryTitle}
            onChange={(summaryTitle) => patch({ summaryTitle })}
          />
          <AreaField
            label={t('summaryText')}
            value={draft.summaryText}
            onChange={(summaryText) => patch({ summaryText })}
          />
        </FieldGroup>
      </SectionBlock>

      <SectionBlock
        title={t('projectsTitle')}
        onAdd={() => patch({ projects: [...draft.projects, newProjectDraft()] })}
      >
        {draft.projects.map((project, index) => (
          <RowCard
            key={index}
            onRemove={() => patch({ projects: draft.projects.filter((_, i) => i !== index) })}
          >
            <FieldGroup>
              <TextField
                label={t('projectName')}
                value={project.name}
                onChange={(name) => patch({ projects: replaceAt(draft.projects, index, { name }) })}
              />
              <TextField
                label={t('role')}
                value={project.role}
                onChange={(role) => patch({ projects: replaceAt(draft.projects, index, { role }) })}
              />
              <AreaField
                label={t('description')}
                value={project.description}
                onChange={(description) =>
                  patch({ projects: replaceAt(draft.projects, index, { description }) })
                }
              />
              <AreaField
                label={t('highlightsHint')}
                value={project.highlights}
                onChange={(highlights) =>
                  patch({ projects: replaceAt(draft.projects, index, { highlights }) })
                }
              />
              <TextField
                label={t('technologiesHint')}
                value={project.technologies}
                onChange={(technologies) =>
                  patch({ projects: replaceAt(draft.projects, index, { technologies }) })
                }
              />
              <AreaField
                label={t('urlsHint')}
                value={project.urls}
                onChange={(urls) => patch({ projects: replaceAt(draft.projects, index, { urls }) })}
              />
            </FieldGroup>
          </RowCard>
        ))}
      </SectionBlock>

      <SectionBlock
        title={t('certificationsTitle')}
        onAdd={() => patch({ certifications: [...draft.certifications, newCertificationDraft()] })}
      >
        {draft.certifications.map((certification, index) => (
          <RowCard
            key={index}
            onRemove={() =>
              patch({ certifications: draft.certifications.filter((_, i) => i !== index) })
            }
          >
            <FieldGroup>
              <TextField
                label={t('certificationName')}
                value={certification.name}
                onChange={(name) =>
                  patch({ certifications: replaceAt(draft.certifications, index, { name }) })
                }
              />
              <TextField
                label={t('issuer')}
                value={certification.issuer}
                onChange={(issuer) =>
                  patch({ certifications: replaceAt(draft.certifications, index, { issuer }) })
                }
              />
              <TextField
                label={t('issueDate')}
                value={certification.issueDateRaw}
                onChange={(issueDateRaw) =>
                  patch({
                    certifications: replaceAt(draft.certifications, index, { issueDateRaw }),
                  })
                }
              />
              <TextField
                label={t('score')}
                value={certification.score}
                onChange={(score) =>
                  patch({ certifications: replaceAt(draft.certifications, index, { score }) })
                }
              />
            </FieldGroup>
          </RowCard>
        ))}
      </SectionBlock>

      <SectionBlock
        title={t('languagesTitle')}
        onAdd={() => patch({ languages: [...draft.languages, newLanguageDraft()] })}
      >
        {draft.languages.map((language, index) => (
          <RowCard
            key={index}
            onRemove={() => patch({ languages: draft.languages.filter((_, i) => i !== index) })}
          >
            <FieldGroup>
              <TextField
                label={t('languageName')}
                value={language.name}
                onChange={(name) =>
                  patch({ languages: replaceAt(draft.languages, index, { name }) })
                }
              />
              <TextField
                label={t('proficiency')}
                value={language.proficiencyRaw}
                onChange={(proficiencyRaw) =>
                  patch({ languages: replaceAt(draft.languages, index, { proficiencyRaw }) })
                }
              />
              <Field>
                <FieldLabel>{t('cefrLabel')}</FieldLabel>
                <NativeSelect
                  aria-label={t('cefrLabel')}
                  value={language.cefr}
                  onChange={(event) =>
                    patch({
                      languages: replaceAt(draft.languages, index, { cefr: event.target.value }),
                    })
                  }
                >
                  <NativeSelectOption value="">{t('cefrNone')}</NativeSelectOption>
                  {CEFR_LEVELS.map((level) => (
                    <NativeSelectOption key={level} value={level}>
                      {t(`cefr.${level}`)}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <TextField
                label={t('testName')}
                value={language.testName}
                onChange={(testName) =>
                  patch({ languages: replaceAt(draft.languages, index, { testName }) })
                }
              />
              <TextField
                label={t('testScore')}
                value={language.testScore}
                onChange={(testScore) =>
                  patch({ languages: replaceAt(draft.languages, index, { testScore }) })
                }
              />
            </FieldGroup>
          </RowCard>
        ))}
      </SectionBlock>

      <SectionBlock
        title={t('additionalTitle')}
        onAdd={() => patch({ additional: [...draft.additional, newAdditionalDraft()] })}
      >
        {draft.additional.map((group, index) => (
          <RowCard
            key={index}
            onRemove={() => patch({ additional: draft.additional.filter((_, i) => i !== index) })}
          >
            <FieldGroup>
              <Field>
                <FieldLabel>{t('additionalGroup')}</FieldLabel>
                <NativeSelect
                  aria-label={t('additionalGroup')}
                  value={group.code}
                  onChange={(event) =>
                    patch({
                      additional: replaceAt(draft.additional, index, { code: event.target.value }),
                    })
                  }
                >
                  {ADDITIONAL_CODES.map((code) => (
                    <NativeSelectOption key={code} value={code}>
                      {t(`additionalCode.${code}`)}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <TextField
                label={t('heading')}
                value={group.heading}
                onChange={(heading) =>
                  patch({ additional: replaceAt(draft.additional, index, { heading }) })
                }
              />
              <AreaField
                label={t('itemsHint')}
                value={group.items}
                onChange={(items) =>
                  patch({ additional: replaceAt(draft.additional, index, { items }) })
                }
              />
            </FieldGroup>
          </RowCard>
        ))}
      </SectionBlock>

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
          {tCommon('cancel')}
        </Button>
        <Button type="submit" disabled={saving || !hasChanges}>
          {saving ? <Spinner /> : null}
          {tCommon('save')}
        </Button>
      </div>
    </form>
  );
}
