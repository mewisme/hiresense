'use client';

import { useMemo } from 'react';
import { useMessages, useTranslations } from 'next-intl';
import { Plus, X } from 'lucide-react';
import { Button } from '@hiresense/ui/components/button';
import { Input } from '@hiresense/ui/components/input';
import { Label } from '@hiresense/ui/components/label';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@hiresense/ui/components/item';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@hiresense/ui/components/select';
import {
  Cascader,
  CascaderContent,
  CascaderEmpty,
  CascaderList,
  CascaderPanel,
  CascaderStatus,
  CascaderTrigger,
} from '@/components/reui/cascader/cascader';
import {
  CascaderBreadcrumb,
  CascaderInput,
  CascaderNav,
} from '@/components/reui/cascader/cascader-nav';
import { CascaderVirtualItems } from '@/components/reui/cascader/cascader-virtual';
import type { CascaderLabels, CascaderNode } from '@/components/reui/cascader/cascader-types';
import type { JobSkillValue, SkillOption } from './types';

/** Search a categorized catalog without mounting thousands of form controls. */
export function JobSkillPicker({
  skills,
  value,
  onChange,
  disabled,
}: {
  skills: SkillOption[];
  value: JobSkillValue[];
  onChange: (value: JobSkillValue[]) => void;
  disabled: boolean;
}) {
  const t = useTranslations('recruiter');
  const p = useTranslations('recruiter.skillPicker');
  const common = useTranslations('common');
  const messages = useMessages();
  const categoryNames = useMemo(
    () => new Map(Object.entries(messages.admin.skillCategoryNames)),
    [messages],
  );
  const byId = useMemo(() => new Map(skills.map((skill) => [skill.id, skill])), [skills]);
  const items = useMemo(() => {
    const groups = new Map<string, CascaderNode>();
    for (const skill of skills) {
      const key = skill.category?.id ?? 'uncategorized';
      let group = groups.get(key);
      if (!group) {
        group = {
          value: `category:${key}`,
          label: skill.category
            ? (categoryNames.get(skill.category.code) ?? skill.category.name)
            : p('uncategorized'),
          children: [],
        };
        groups.set(key, group);
      }
      group.children!.push({
        value: skill.id,
        label: skill.name,
        keywords: [skill.normalizedName],
      });
    }
    return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [skills, categoryNames, p]);
  const labels = useMemo<Partial<CascaderLabels>>(
    () => ({
      search: p('search'),
      back: common('back'),
      empty: p('noResults'),
      loading: common('loading'),
      loadingMore: p('loadingMore'),
      loadMore: p('loadMore'),
      error: p('loadError'),
      retry: common('retry'),
      rootLevel: p('categories'),
      panelLabel: p('catalog'),
      breadcrumbLabel: p('breadcrumb'),
      pathSeparator: '›',
      actionsLabel: common('actions'),
      selectedCount: (count) => p('selectedCount', { count }),
      itemCount: (count) => p('itemCount', { count }),
      branchAffordance: p('openCategory'),
      selectedState: p('selected'),
      partiallySelectedState: p('partiallySelected'),
      keyboardHint: () => p('keyboardHint'),
      rootAnnouncement: (count) => p('rootAnnouncement', { count }),
      expandedAnnouncement: (label, count) => p('expandedAnnouncement', { label, count }),
      collapsedAnnouncement: (label) => p('collapsedAnnouncement', { label }),
      levelAnnouncement: (label, _depth, count) => p('levelAnnouncement', { label, count }),
      resultsAnnouncement: (count) => p('resultsAnnouncement', { count }),
      searchingAnnouncement: p('searching'),
    }),
    [common, p],
  );

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Cascader
        multiple
        items={items}
        value={value.map((skill) => skill.skillId)}
        onValueChange={(ids) => {
          const existing = new Map(value.map((skill) => [skill.skillId, skill]));
          onChange(ids.map((skillId) => existing.get(skillId) ?? { skillId, isRequired: true }));
        }}
        searchScope="global"
        revealSelected={false}
        labels={labels}
        disabled={disabled || skills.length === 0}
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <CascaderTrigger
            aria-label={p('addSkills')}
            render={<Button type="button" variant="outline" className="justify-between gap-2" />}
          >
            <Plus aria-hidden="true" />
            {p('addSkills')}
          </CascaderTrigger>
          <p className="text-xs text-muted-foreground">{p('hint')}</p>
        </div>
        <CascaderContent className="w-96 max-w-[calc(100vw-2rem)]">
          <CascaderPanel>
            <CascaderNav>
              <CascaderInput />
            </CascaderNav>
            <CascaderBreadcrumb />
            <CascaderEmpty />
            <CascaderList maxHeight={288}>
              <CascaderVirtualItems />
            </CascaderList>
            <CascaderStatus />
          </CascaderPanel>
        </CascaderContent>
      </Cascader>

      {value.length === 0 ? (
        <p className="text-sm text-muted-foreground" role="status">
          {p('noneSelected')}
        </p>
      ) : (
        <ItemGroup aria-label={p('selectedSkills')}>
          {value.map((selected) => {
            const skill = byId.get(selected.skillId);
            const name = skill?.name ?? p('unavailableSkill');
            const category = skill?.category;
            return (
              <Item
                key={selected.skillId}
                role="listitem"
                variant="outline"
                size="sm"
                className="items-start"
              >
                <ItemContent className="min-w-0 sm:min-w-40">
                  <ItemTitle className="max-w-full line-clamp-none break-words">{name}</ItemTitle>
                  <ItemDescription>
                    {category
                      ? (categoryNames.get(category.code) ?? category.name)
                      : p('uncategorized')}
                  </ItemDescription>
                </ItemContent>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={disabled}
                  className="sm:order-last"
                  aria-label={p('removeSkill', { name })}
                  onClick={() =>
                    onChange(value.filter((item) => item.skillId !== selected.skillId))
                  }
                >
                  <X aria-hidden="true" />
                </Button>
                <ItemActions className="w-full flex-wrap sm:w-auto">
                  <Select
                    value={selected.isRequired ? 'required' : 'preferred'}
                    disabled={disabled}
                    onValueChange={(next) => {
                      if (next)
                        onChange(
                          value.map((item) =>
                            item.skillId === selected.skillId
                              ? { ...item, isRequired: next === 'required' }
                              : item,
                          ),
                        );
                    }}
                  >
                    <SelectTrigger
                      size="sm"
                      className="w-28"
                      aria-label={p('priorityForSkill', { name })}
                    >
                      <SelectValue>
                        {selected.isRequired ? t('required') : t('preferred')}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="required">{t('required')}</SelectItem>
                      <SelectItem value="preferred">{t('preferred')}</SelectItem>
                    </SelectContent>
                  </Select>
                  <div className="flex items-center gap-2">
                    <Input
                      id={`skill-experience-${selected.skillId}`}
                      type="number"
                      min={0}
                      step={1}
                      value={selected.minExperienceMonths ?? ''}
                      disabled={disabled}
                      onChange={(event) =>
                        onChange(
                          value.map((item) =>
                            item.skillId === selected.skillId
                              ? { ...item, minExperienceMonths: event.target.value }
                              : item,
                          ),
                        )
                      }
                      aria-label={t('minExperienceForSkill', { name })}
                      placeholder={p('noMinimum')}
                      className="w-28"
                    />
                    <Label
                      htmlFor={`skill-experience-${selected.skillId}`}
                      className="text-xs text-muted-foreground"
                    >
                      {p('months')}
                    </Label>
                  </div>
                </ItemActions>
              </Item>
            );
          })}
        </ItemGroup>
      )}
    </div>
  );
}
