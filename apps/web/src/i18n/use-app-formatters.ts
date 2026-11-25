'use client';

import { useLocale, useTranslations } from 'next-intl';

type DateValue = string | number | Date;

function toDate(value: DateValue) {
  return value instanceof Date ? value : new Date(value);
}

export function useAppFormatters() {
  const locale = useLocale();
  const t = useTranslations('format');

  function number(value: number | bigint, options?: Intl.NumberFormatOptions) {
    return new Intl.NumberFormat(locale, options).format(value);
  }

  function date(value: DateValue, options: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }) {
    return new Intl.DateTimeFormat(locale, options).format(toDate(value));
  }

  function dateOrNull(value: DateValue | null | undefined, options?: Intl.DateTimeFormatOptions) {
    if (value == null) return null;
    const parsed = toDate(value);
    return Number.isNaN(parsed.getTime()) ? null : date(parsed, options);
  }

  function dateTime(value: DateValue, timeZone?: string) {
    return date(value, {
      dateStyle: 'medium',
      timeStyle: 'short',
      ...(timeZone ? { timeZone } : {}),
    });
  }

  function compactNumber(value: number) {
    return number(value, { notation: 'compact', maximumFractionDigits: 1 });
  }

  function bytes(value: number | bigint) {
    return t('bytes', { value: typeof value === 'bigint' ? Number(value) : value });
  }

  function salaryRange(min: number | null, max: number | null, currency: string) {
    if (min == null && max == null) return t('salaryNegotiable');
    if (min != null && max != null)
      return t('salaryRange', { min: compactNumber(min), max: compactNumber(max), currency });
    if (min != null) return t('salaryFrom', { value: compactNumber(min), currency });
    return t('salaryUpTo', { value: compactNumber(max ?? 0), currency });
  }

  function employeeRange(min: number | null, max: number | null) {
    if (min != null && max != null)
      return t('employeeRange', { min: number(min), max: number(max) });
    if (min != null) return t('employeeFrom', { value: number(min) });
    if (max != null) return t('employeeUpTo', { value: number(max) });
    return t('employeeUnknown');
  }

  return {
    locale,
    number,
    date,
    dateOrNull,
    dateTime,
    compactNumber,
    bytes,
    salaryRange,
    employeeRange,
  };
}
