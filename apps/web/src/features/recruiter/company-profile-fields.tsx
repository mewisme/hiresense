'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Plus, X } from 'lucide-react';
import { Badge } from '@/components/reui/badge';
import { Button } from '@hiresense/ui/components/button';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@hiresense/ui/components/field';
import { Input } from '@hiresense/ui/components/input';
import { Textarea } from '@hiresense/ui/components/textarea';
import type { CompanyDetail, CompanyProfileValue } from './types';

export function createEmptyCompanyProfile(): CompanyProfileValue {
  return {
    name: '',
    description: '',
    websiteUrl: '',
    headquartersAddress: '',
    companySizeMin: '',
    companySizeMax: '',
    industries: [],
  };
}

export function companyProfileFromDetail(company: CompanyDetail): CompanyProfileValue {
  return {
    name: company.name,
    description: company.description ?? '',
    websiteUrl: company.websiteUrl ?? '',
    headquartersAddress: company.headquartersAddress ?? '',
    companySizeMin: company.companySizeMin?.toString() ?? '',
    companySizeMax: company.companySizeMax?.toString() ?? '',
    industries: company.industries.map((industry) => industry.name),
  };
}

export function toCompanyProfilePayload(value: CompanyProfileValue) {
  return {
    name: value.name.trim(),
    description: nullableText(value.description),
    websiteUrl: nullableText(value.websiteUrl),
    headquartersAddress: nullableText(value.headquartersAddress),
    companySizeMin: nullableNumber(value.companySizeMin),
    companySizeMax: nullableNumber(value.companySizeMax),
    industries: value.industries,
  };
}

export function CompanyProfileFields({
  value,
  onChange,
  required = false,
}: {
  value: CompanyProfileValue;
  onChange: (value: CompanyProfileValue) => void;
  required?: boolean;
}) {
  const t = useTranslations('recruiter');
  function set<K extends keyof CompanyProfileValue>(key: K, next: CompanyProfileValue[K]) {
    onChange({ ...value, [key]: next });
  }

  return (
    <FieldGroup>
      <Field>
        <FieldLabel htmlFor="companyName">{t('companyName')}</FieldLabel>
        <Input
          id="companyName"
          required
          value={value.name}
          onChange={(event) => set('name', event.target.value)}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="companyDescription">{t('description')}</FieldLabel>
        <Textarea
          id="companyDescription"
          rows={4}
          required={required}
          value={value.description}
          onChange={(event) => set('description', event.target.value)}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="companyWebsite">{t('website')}</FieldLabel>
        <Input
          id="companyWebsite"
          type="url"
          placeholder={t('websitePlaceholder')}
          required={required}
          value={value.websiteUrl}
          onChange={(event) => set('websiteUrl', event.target.value)}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="companyHeadquarters">{t('headquartersAddress')}</FieldLabel>
        <Textarea
          id="companyHeadquarters"
          rows={3}
          required={required}
          value={value.headquartersAddress}
          onChange={(event) => set('headquartersAddress', event.target.value)}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="companySizeMin">{t('companySizeMinimum')}</FieldLabel>
          <Input
            id="companySizeMin"
            type="number"
            min={1}
            required={required}
            value={value.companySizeMin}
            onChange={(event) => set('companySizeMin', event.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="companySizeMax">{t('companySizeMaximum')}</FieldLabel>
          <Input
            id="companySizeMax"
            type="number"
            min={1}
            required={required}
            value={value.companySizeMax}
            onChange={(event) => set('companySizeMax', event.target.value)}
          />
        </Field>
      </div>
      <IndustryInput
        values={value.industries}
        required={required}
        onChange={(industries) => set('industries', industries)}
      />
    </FieldGroup>
  );
}

function IndustryInput({
  values,
  onChange,
  required,
}: {
  values: string[];
  onChange: (values: string[]) => void;
  required: boolean;
}) {
  const t = useTranslations('recruiter');
  const [draft, setDraft] = useState('');

  function addIndustry() {
    const name = draft.normalize('NFKC').trim().replace(/\s+/g, ' ');
    if (!name) return;
    if (!values.some((item) => normalizeIndustry(item) === normalizeIndustry(name)))
      onChange([...values, name]);
    setDraft('');
  }

  return (
    <Field>
      <FieldLabel htmlFor="companyIndustry">{t('industries')}</FieldLabel>
      <FieldDescription>
        {t('industriesHint')}
        {required ? t('industriesRequired') : ''}
      </FieldDescription>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id="companyIndustry"
          placeholder={t('industriesPlaceholder')}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ',') return;
            event.preventDefault();
            addIndustry();
          }}
        />
        <Button type="button" variant="outline" onClick={addIndustry}>
          <Plus />
          {t('add')}
        </Button>
      </div>
      {values.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {values.map((industry) => (
            <Badge key={normalizeIndustry(industry)} variant="outline" className="gap-1">
              {industry}
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={t('removeIndustry', { name: industry })}
                onClick={() => onChange(values.filter((item) => item !== industry))}
              >
                <X />
              </Button>
            </Badge>
          ))}
        </div>
      ) : null}
    </Field>
  );
}

function normalizeIndustry(value: string) {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US');
}

function nullableText(value: string) {
  return value.trim() || null;
}

function nullableNumber(value: string) {
  return value.trim() ? Number(value) : null;
}
