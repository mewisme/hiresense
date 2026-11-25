'use client';

import { useMemo } from 'react';
import { Building2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { CandidateRecommendationRunView } from '@hiresense/types';
import { Button } from '@hiresense/ui/components/button';
import {
  Cascader,
  CascaderContent,
  CascaderEmpty,
  CascaderList,
  CascaderPanel,
  CascaderStatus,
  CascaderTrigger,
} from '@/components/reui/cascader/cascader';
import { CascaderFooter } from '@/components/reui/cascader/cascader-footer';
import { CascaderItems } from '@/components/reui/cascader/cascader-item';
import { CascaderInput, CascaderNav, CascaderValue } from '@/components/reui/cascader/cascader-nav';

export function IndustryFilter({
  industries,
  value,
  onChange,
  disabled,
}: {
  industries: CandidateRecommendationRunView['filterOptions']['industries'] | undefined;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const t = useTranslations('candidate.groundedRecommendations');
  const common = useTranslations('common.tableFilters');
  const items = useMemo(
    () => industries?.map((industry) => ({ value: industry.id, label: industry.name })) ?? [],
    [industries],
  );
  const pickerLabels = {
    search: t('industrySearch'),
    empty: t('industryEmpty'),
    rootLevel: t('industryLabel'),
    panelLabel: t('industryAria'),
    back: common('back'),
    actionsLabel: common('actionsLabel'),
    selectedState: t('industrySelected'),
    keyboardHint: () => t('industryKeyboardHint'),
    itemCount: (count: number) => common('itemCount', { count }),
    rootAnnouncement: (count: number) => common('itemCount', { count }),
    resultsAnnouncement: (count: number) => common('resultsAnnouncement', { count }),
  };

  return (
    <Cascader
      id="recommendation-industry"
      items={items}
      value={value}
      onValueChange={onChange}
      disabled={disabled}
      labels={pickerLabels}
      filter={(node, query) => {
        const fold = (text: string) =>
          text.toLocaleLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
        return fold(node.label).includes(fold(query.trim()));
      }}
      actions={
        value
          ? [{ value: 'clear', label: t('anyIndustry'), onSelect: () => onChange('') }]
          : undefined
      }
    >
      <CascaderTrigger
        aria-label={t('industryAria')}
        render={
          <Button
            type="button"
            variant="outline"
            className="w-full min-w-0 justify-start font-normal"
          />
        }
      >
        <Building2 aria-hidden="true" className="text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-left">
          <CascaderValue placeholder={t('anyIndustry')} />
        </span>
      </CascaderTrigger>
      <CascaderContent className="w-(--anchor-width) min-w-72 max-w-[calc(100vw-2rem)]">
        <CascaderPanel>
          <CascaderNav>
            <CascaderInput />
          </CascaderNav>
          <CascaderEmpty />
          <CascaderList>
            <CascaderItems />
          </CascaderList>
          <CascaderStatus />
          {value ? <CascaderFooter /> : null}
        </CascaderPanel>
      </CascaderContent>
    </Cascader>
  );
}
