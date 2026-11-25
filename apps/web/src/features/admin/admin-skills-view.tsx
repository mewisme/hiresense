'use client';

import { useEffect, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { parseAsString } from 'nuqs';
import { useMessages, useTranslations } from 'next-intl';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Badge } from '@/components/reui/badge';
import { Button } from '@hiresense/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@hiresense/ui/components/dialog';
import { Input } from '@hiresense/ui/components/input';
import { Label } from '@hiresense/ui/components/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@hiresense/ui/components/select';
import { Textarea } from '@hiresense/ui/components/textarea';
import { TableFilters } from '@/components/reui/table-filters';
import { Frame, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame';
import { PageHeader } from '@/components/page/page-header';
import { useFilterQueryState } from '@/hooks/use-filter-query-state';
import { apiRequest } from '@/lib/api-client';
import { SkillDirectoryTable, type SkillDirectoryItem } from './skill-directory-table';

interface SkillCategory {
  id: string;
  code: string;
  name: string;
  description: string | null;
}

const filterParsers = {
  category: parseAsString.withDefault(''),
  q: parseAsString.withDefault(''),
};

function searchText(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();
}

export function AdminSkillsView() {
  const t = useTranslations('admin');
  const messages = useMessages();
  const categoryNames = useMemo(
    () => new Map(Object.entries(messages.admin.skillCategoryNames)),
    [messages],
  );
  const [{ category: categoryCode, q }, setFilters] = useFilterQueryState(filterParsers);
  const [data, setData] = useState<{
    categories: SkillCategory[];
    skills: SkillDirectoryItem[];
  } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [createCategoryId, setCreateCategoryId] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const categories = data?.categories ?? [];
  const allSkills = useMemo(() => data?.skills ?? [], [data]);
  const loading = data === null && loadError === null;
  const categoryLabel = (category: { code: string; name: string }) =>
    categoryNames.get(category.code) ?? category.name;

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      apiRequest<SkillCategory[]>('/api/skill-categories'),
      apiRequest<SkillDirectoryItem[]>('/api/skills'),
    ])
      .then(([nextCategories, skills]) => {
        if (!cancelled) {
          setData({ categories: nextCategories, skills });
          setLoadError(null);
        }
      })
      .catch(() => {
        if (!cancelled) setLoadError(t('loadSkillsError'));
      });
    return () => {
      cancelled = true;
    };
  }, [reload, t]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const skill of allSkills) {
      const code = skill.category?.code ?? '__uncategorized';
      counts[code] = (counts[code] ?? 0) + 1;
    }
    return counts;
  }, [allSkills]);

  const sortedCategories = [...categories].sort((a, b) =>
    categoryLabel(a).localeCompare(categoryLabel(b)),
  );
  const selectedCategory = categories.find((category) => category.code === categoryCode);
  const createCategoryItems = sortedCategories.map((category) => ({
    value: category.id,
    label: categoryLabel(category),
  }));
  const categoryOptions = [
    ...sortedCategories.map((category) => ({
      value: category.code,
      label: categoryLabel(category),
      count: categoryCounts[category.code] ?? 0,
    })),
    ...(categoryCounts.__uncategorized
      ? [
          {
            value: '__uncategorized',
            label: t('uncategorizedSkills'),
            count: categoryCounts.__uncategorized,
          },
        ]
      : []),
  ];
  const skills = useMemo(() => {
    const query = searchText(q.trim());
    return allSkills.filter(
      (skill) =>
        (!categoryCode || (skill.category?.code ?? '__uncategorized') === categoryCode) &&
        (!query ||
          searchText(`${skill.name} ${skill.normalizedName} ${skill.description ?? ''}`).includes(
            query,
          )),
    );
  }, [allSkills, categoryCode, q]);

  function openCreate() {
    setCreateCategoryId(selectedCategory?.id ?? '');
    setCreateError(null);
    setNotice(null);
    setCreateOpen(true);
  }

  async function createSkill(event: React.FormEvent) {
    event.preventDefault();
    if (!createCategoryId || !name.trim()) return;
    setCreating(true);
    setCreateError(null);
    try {
      const skill = await apiRequest<SkillDirectoryItem>('/api/skills', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          categoryId: createCategoryId,
          description: description.trim() || undefined,
        }),
      });
      setData((current) =>
        current
          ? {
              ...current,
              skills: [...current.skills, skill].sort((a, b) => a.name.localeCompare(b.name)),
            }
          : current,
      );
      setName('');
      setDescription('');
      setCreateOpen(false);
      setNotice(t('skillCreatedNotice'));
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : t('createSkillError'));
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title={t('skillsTitle')}
        description={t('skillsDescription')}
        action={
          <Button type="button" onClick={openCreate} disabled={!data}>
            <Plus aria-hidden />
            {t('createSkillLabel')}
          </Button>
        }
      />
      {notice ? (
        <Alert>
          <AlertTitle>{t('success')}</AlertTitle>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {loadError ? (
        <Alert variant="destructive">
          <AlertTitle>{t('loadSkillsErrorTitle')}</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-3">
            {loadError}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setLoadError(null);
                setReload((value) => value + 1);
              }}
            >
              {t('retrySkills')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      <Frame className="min-w-0">
        <FrameHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <FrameTitle>
              {selectedCategory
                ? categoryLabel(selectedCategory)
                : categoryCode === '__uncategorized'
                  ? t('uncategorizedSkills')
                  : t('allSkillsLabel')}
            </FrameTitle>
            <Badge variant="outline" className="tabular-nums">
              {t('skillsCount', { count: skills.length })}
            </Badge>
          </div>
          <TableFilters
            fields={[
              { id: 'q', label: t('searchSkillsPlaceholder'), type: 'text' },
              {
                id: 'category',
                label: t('tableCategory'),
                type: 'select',
                options: categoryOptions.map((category) => ({
                  value: category.value,
                  label: `${category.label} (${category.count})`,
                })),
              },
            ]}
            values={{ category: categoryCode, q }}
            onChange={(values) =>
              void setFilters({
                category: values.category ?? '',
                q: values.q ?? '',
              })
            }
          />
        </FrameHeader>
        <FramePanel className="p-0">
          <SkillDirectoryTable
            key={`${categoryCode}:${q}`}
            skills={skills}
            categoryLabel={categoryLabel}
            loading={loading}
            onClearFilters={
              categoryCode || q ? () => void setFilters({ category: '', q: '' }) : undefined
            }
          />
        </FramePanel>
      </Frame>
      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          if (!creating) setCreateOpen(open);
        }}
      >
        <DialogContent closeLabel={t('closeSkillDialog')}>
          <DialogHeader>
            <DialogTitle>{t('createSkillLabel')}</DialogTitle>
            <DialogDescription>{t('createSkillDescription')}</DialogDescription>
          </DialogHeader>
          <form onSubmit={createSkill} className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="skill-name">{t('skillNamePlaceholder')}</Label>
              <Input
                id="skill-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                required
                disabled={creating}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="skill-category">{t('tableCategory')}</Label>
              <Select
                value={createCategoryId || null}
                items={createCategoryItems}
                onValueChange={(value) => setCreateCategoryId(value ?? '')}
                required
                disabled={creating}
              >
                <SelectTrigger id="skill-category" className="w-full">
                  <SelectValue placeholder={t('categoryRequiredPlaceholder')} />
                </SelectTrigger>
                <SelectContent>
                  {createCategoryItems.map((category) => (
                    <SelectItem key={category.value} value={category.value}>
                      {category.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="skill-description">{t('descriptionPlaceholder')}</Label>
              <Textarea
                id="skill-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                rows={3}
                disabled={creating}
              />
            </div>
            {createError ? (
              <Alert variant="destructive">
                <AlertDescription>{createError}</AlertDescription>
              </Alert>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
                disabled={creating}
              >
                {t('cancelSkillCreation')}
              </Button>
              <Button type="submit" disabled={creating || !name.trim() || !createCategoryId}>
                {creating ? t('creating') : t('createSkillLabel')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
