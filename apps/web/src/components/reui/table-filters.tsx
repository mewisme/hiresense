'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Filters } from '@/components/reui/filters/filters';
import { createFilterQuery, createFilterRule } from '@/components/reui/filters/filters-query';
import type {
  FilterField,
  FilterLabels,
  FilterQuery,
} from '@/components/reui/filters/filters-types';

function operatorFor(field: FilterField) {
  return field.type === 'text' ? 'contains' : field.type === 'number' ? 'gte' : 'is';
}

function queryFor(fields: FilterField[], values: Record<string, string>): FilterQuery {
  return createFilterQuery(
    fields
      .filter((field) => values[field.id])
      .map((field) =>
        createFilterRule({
          id: `table-${field.id}`,
          path: [field.id],
          operator: operatorFor(field),
          value: field.type === 'number' ? Number(values[field.id]) : values[field.id],
        }),
      ),
  );
}

/** c-filters-7's chip bar, restricted to the scalar conditions our list APIs support. */
export function TableFilters({
  fields,
  values,
  onChange,
  className,
}: {
  fields: FilterField[];
  values: Record<string, string>;
  onChange: (values: Record<string, string>) => void;
  className?: string;
}) {
  const t = useTranslations('common.tableFilters');
  const source = JSON.stringify(
    Object.entries(values)
      .filter(([, value]) => value !== '')
      .sort(),
  );
  const [draft, setDraft] = useState<{ source: string; query: FilterQuery; pending?: string }>(
    () => ({
      source,
      query: queryFor(fields, values),
    }),
  );
  // External resets (including dependent filters) replace the draft; unfinished edits stay local.
  const query =
    draft.source === source || draft.pending === source ? draft.query : queryFor(fields, values);
  if (draft.source !== source) setDraft({ source, query });

  const schema = fields.map((field) => {
    const operator = operatorFor(field);
    return {
      ...field,
      defaultOperator: operator,
      disabled:
        field.disabled ||
        query.rules.some((rule) => rule.type === 'rule' && rule.path[0] === field.id),
      operators: [{ value: operator, label: t(operator), arity: 'one' as const }],
    };
  });
  const labels = useMemo<Partial<FilterLabels>>(
    () => ({
      addFilter: t('addFilter'),
      clearAll: t('clearAll'),
      clear: t('clear'),
      searchFields: t('searchFields'),
      searchOperators: t('searchOperators'),
      searchOptions: t('searchOptions'),
      back: t('back'),
      apply: t('apply'),
      discard: t('discard'),
      empty: t('empty'),
      loading: t('loading'),
      loadingMore: t('loadingMore'),
      loadMore: t('loadMore'),
      error: t('error'),
      retry: t('retry'),
      remove: t('remove'),
      filtersLabel: t('filtersLabel'),
      fieldsLabel: t('fieldsLabel'),
      actionsLabel: t('actionsLabel'),
      valuePlaceholder: t('valuePlaceholder'),
      selectPlaceholder: t('selectPlaceholder'),
      noValue: t('noValue'),
      selectCondition: t('selectCondition'),
      incomplete: t('incomplete'),
      where: t('where'),
      and: t('and'),
      or: t('or'),
      issueOperator: t('selectCondition'),
      issueValue: t('issueValue'),
      chipMenu: (field) => t('chipMenu', { field }),
      itemCount: (count) => t('itemCount', { count }),
      resultsAnnouncement: (count) => t('resultsAnnouncement', { count }),
      countAnnouncement: (count) => t('countAnnouncement', { count }),
      valueCount: (count) => t('valueCount', { count }),
    }),
    [t],
  );

  return (
    <Filters
      className={className}
      fields={schema}
      query={query}
      labels={labels}
      size="sm"
      showClear
      menuClassName="[&_[data-filter-action=duplicate]]:hidden [&_[data-filter-action=negate]]:hidden"
      onBeforeQueryChange={(next, details) => {
        if (details.reason === 'duplicate' || details.reason === 'negate') return false;
        const seen = new Set<string>();
        return (
          next.combinator === 'and' &&
          next.rules.every((rule) => {
            if (rule.type !== 'rule' || rule.negated || rule.path.length !== 1) return false;
            const field = fields.find((item) => item.id === rule.path[0]);
            if (!field || seen.has(field.id)) return false;
            seen.add(field.id);
            return !rule.operator || rule.operator === operatorFor(field);
          })
        );
      }}
      onQueryChange={(next) => {
        const applied = Object.fromEntries(fields.map((field) => [field.id, '']));
        for (const rule of next.rules) {
          if (rule.type !== 'rule' || !rule.operator || rule.value == null || rule.value === '')
            continue;
          const field = fields.find((item) => item.id === rule.path[0]);
          if (!field || (field.type === 'number' && !Number.isFinite(Number(rule.value)))) continue;
          applied[field.id] = String(rule.value);
        }
        const nextSource = JSON.stringify(
          Object.entries(applied)
            .filter(([, value]) => value !== '')
            .sort(),
        );
        setDraft({ source, pending: nextSource, query: next });
        if (nextSource !== source) onChange(applied);
      }}
    />
  );
}
