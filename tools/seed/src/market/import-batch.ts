import { Prisma } from '../../../../apps/api/src/generated/prisma/client.js';
import type { ParsedCategoryTree } from './categories.js';
import {
  buildLocationIndex,
  planLocationRows,
  resolveLocationIds,
  type LocationIndex,
  type LocationNode,
} from './locations.js';
import {
  FROZEN_JOB_STATUSES,
  SlugAllocator,
  chunk,
  decideJobAction,
  isExpired,
  isFrozenJob,
  slugCandidates,
  type JobAction,
} from './import-plan.js';
import { SOURCE, type NormalizedCompanyV2, type NormalizedJobV2 } from './schema.js';
import { slugifyName } from './slug.js';
import { displayText, normalizedKey } from './text.js';

export interface ImportReport {
  selected: number;
  invalid: number;
  createdCompanies: number;
  reusedCompanies: number;
  createdJobs: number;
  reusedJobs: number;
  newVersions: number;
  unchanged: number;
  closed: number;
  skillsUpserted: number;
  unknownCategories: number;
  /** Selected jobs skipped because their company is not imported. */
  skippedNoCompany: number;
  dryRun: boolean;
}

const UPSERT_CHUNK = 500;

type Tx = Prisma.TransactionClient;

interface IdRow {
  id: bigint;
  normalizedName: string;
}

/** Collect label -> display name keyed by the normalized lookup key (first spelling wins). */
function labelMap(into: Map<string, string>, names: Iterable<string>): void {
  for (const raw of names) {
    const name = displayText(raw);
    const key = normalizedKey(name);
    if (key && !into.has(key)) into.set(key, name);
  }
}

async function upsertNamed(
  tx: Tx,
  names: Map<string, string>,
  statement: (values: Prisma.Sql) => Prisma.Sql,
): Promise<Map<string, bigint>> {
  const ids = new Map<string, bigint>();
  const entries = [...names].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  for (const part of chunk(entries, UPSERT_CHUNK)) {
    const values = Prisma.join(part.map(([key, name]) => Prisma.sql`(${name}, ${key})`));
    const rows = await tx.$queryRaw<IdRow[]>(statement(values));
    for (const row of rows) ids.set(row.normalizedName, row.id);
  }
  return ids;
}

function upsertIndustries(tx: Tx, names: Map<string, string>) {
  return upsertNamed(
    tx,
    names,
    (values) => Prisma.sql`
      INSERT INTO public.industries (name, normalized_name)
      VALUES ${values}
      ON CONFLICT (normalized_name) DO UPDATE SET is_active = TRUE
      RETURNING id, normalized_name AS "normalizedName"`,
  );
}

/**
 * Resolve crawled skill labels to canonical skills: exact name (a retired
 * variant resolves to its canonical row), then alias, then match key
 * (diacritics/punctuation/affix variants). Only labels with no match create a
 * new skill.
 */
async function upsertSkills(tx: Tx, names: Map<string, string>) {
  const ids = new Map<string, bigint>();
  const entries = [...names].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const resolve = async (part: [string, string][]) => {
    const values = Prisma.join(part.map(([key, name]) => Prisma.sql`(${name}, ${key})`));
    return tx.$queryRaw<{ normalizedName: string; id: bigint | null }[]>(Prisma.sql`
      WITH input(name, normalized_name) AS (VALUES ${values})
      SELECT i.normalized_name AS "normalizedName",
        COALESCE(
          (SELECT COALESCE(s.canonical_skill_id, s.id)
             FROM public.skills s WHERE s.normalized_name = i.normalized_name),
          (SELECT a.skill_id
             FROM public.skill_aliases a WHERE a.normalized_alias = i.normalized_name),
          (SELECT k.id FROM public.skills k
            WHERE k.canonical_skill_id IS NULL
              AND public.skill_match_key(k.normalized_name) = public.skill_match_key(i.normalized_name))
        ) AS id
      FROM input i`);
  };
  for (const part of chunk(entries, UPSERT_CHUNK)) {
    let rows = await resolve(part);
    const missing = part.filter(
      ([key]) => rows.find((row) => row.normalizedName === key)?.id == null,
    );
    if (missing.length) {
      const values = Prisma.join(missing.map(([key, name]) => Prisma.sql`(${name}, ${key})`));
      // A concurrent importer may create the same label first; re-resolve below.
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO public.skills (name, normalized_name)
        VALUES ${values}
        ON CONFLICT DO NOTHING`);
      rows = await resolve(part);
    }
    const resolved = rows.flatMap((row) => (row.id == null ? [] : [row.id]));
    if (resolved.length)
      await tx.$executeRaw(Prisma.sql`
        UPDATE public.skills SET is_active = TRUE
        WHERE id = ANY(${resolved}::bigint[]) AND NOT is_active AND canonical_skill_id IS NULL`);
    for (const row of rows) if (row.id != null) ids.set(row.normalizedName, row.id);
  }
  return ids;
}

function upsertBenefitTags(tx: Tx, names: Map<string, string>) {
  return upsertNamed(
    tx,
    names,
    (values) => Prisma.sql`
      INSERT INTO public.benefit_tags (name, normalized_name)
      VALUES ${values}
      ON CONFLICT (normalized_name) DO UPDATE SET name = public.benefit_tags.name
      RETURNING id, normalized_name AS "normalizedName"`,
  );
}

/**
 * Upsert the category tree (ordered by external id) and its parent/child edges.
 * Slugs are assigned on insert only and never recomputed.
 */
export async function importCategories(
  tx: Tx,
  tree: ParsedCategoryTree,
): Promise<Map<number, bigint>> {
  const existing = await tx.jobCategory.findMany({
    where: { source: SOURCE },
    select: { id: true, externalId: true, name: true, level: true },
  });
  const byExternal = new Map(existing.map((row) => [row.externalId, row]));
  const slugs = await tx.jobCategory.findMany({ select: { slug: true } });
  const allocator = new SlugAllocator(slugs.map((row) => row.slug));

  const creates: Prisma.JobCategoryCreateManyInput[] = [];
  const renames: { id: bigint; name: string; level: number }[] = [];
  for (const node of [...tree.nodes.values()].sort((a, b) => a.id - b.id)) {
    const current = byExternal.get(node.id);
    if (!current) {
      creates.push({
        source: SOURCE,
        externalId: node.id,
        level: node.level,
        name: node.name,
        slug: allocator.assign(slugifyName(node.name, 100), 'category', String(node.id)),
      });
    } else if (current.name !== node.name || current.level !== node.level) {
      renames.push({ id: current.id, name: node.name, level: node.level });
    }
  }
  const idByExternal = new Map(existing.map((row) => [row.externalId, row.id]));
  if (creates.length) {
    const created = await tx.jobCategory.createManyAndReturn({
      data: creates,
      select: { id: true, externalId: true },
    });
    for (const row of created) idByExternal.set(row.externalId, row.id);
  }
  for (const rename of renames) {
    await tx.jobCategory.update({
      where: { id: rename.id },
      data: { name: rename.name, level: rename.level },
    });
  }

  const edges: Prisma.JobCategoryEdgeCreateManyInput[] = [];
  for (const node of tree.nodes.values()) {
    const parentId = idByExternal.get(node.id);
    if (parentId == null) continue;
    for (const childExternal of node.childIds) {
      const childId = idByExternal.get(childExternal);
      if (childId != null) edges.push({ parentId, childId });
    }
  }
  for (const part of chunk(edges, 2000)) {
    await tx.jobCategoryEdge.createMany({ data: part, skipDuplicates: true });
  }
  return idByExternal;
}

/** Company lookups used by dry run and the real import. */
/**
 * Upsert provinces, then their wards/districts, and point deprecated provinces at the
 * province they were merged into. Returns the lookup index used to link job locations.
 */
export async function importLocations(tx: Tx, nodes: LocationNode[]): Promise<LocationIndex> {
  const plan = planLocationRows(nodes);
  const existing = await tx.location.findMany({ where: { source: SOURCE } });
  const idByExternal = new Map(existing.map((row) => [row.externalId, row.id]));
  const byExternal = new Map(existing.map((row) => [row.externalId, row]));

  const toData = (row: (typeof plan)[number], parentId: bigint | null) => ({
    kind: row.kind,
    parentId,
    name: row.shortName,
    fullName: row.name,
    nameWithPrefix: row.nameWithPrefix,
    alias: row.alias,
    isDeprecated: row.deprecated,
    countryCode: row.countryCode,
  });

  for (const level of [
    plan.filter((r) => r.kind === 'PROVINCE'),
    plan.filter((r) => r.kind !== 'PROVINCE'),
  ]) {
    const creates: Prisma.LocationCreateManyInput[] = [];
    for (const row of level) {
      const parentId = row.parent === 0 ? null : (idByExternal.get(row.parent) ?? null);
      if (row.parent !== 0 && parentId == null) continue;
      const current = byExternal.get(row.id);
      if (!current) {
        creates.push({ source: SOURCE, externalId: row.id, ...toData(row, parentId) });
        continue;
      }
      const data = toData(row, parentId);
      const changed =
        current.kind !== data.kind ||
        current.parentId !== data.parentId ||
        current.name !== data.name ||
        current.fullName !== data.fullName ||
        current.nameWithPrefix !== data.nameWithPrefix ||
        current.alias !== data.alias ||
        current.isDeprecated !== data.isDeprecated ||
        current.countryCode !== data.countryCode;
      if (changed) await tx.location.update({ where: { id: current.id }, data });
    }
    for (const part of chunk(creates, 1000)) {
      const created = await tx.location.createManyAndReturn({
        data: part,
        select: { id: true, externalId: true },
      });
      for (const row of created) idByExternal.set(row.externalId, row.id);
    }
  }

  // Deprecated provinces point at the province that replaced them.
  for (const row of plan) {
    if (row.kind !== 'PROVINCE') continue;
    const id = idByExternal.get(row.id);
    const targetExternal =
      row.newProvinceId != null && row.newProvinceId !== row.id ? row.newProvinceId : null;
    const mergedIntoId = targetExternal == null ? null : (idByExternal.get(targetExternal) ?? null);
    if (id != null && (byExternal.get(row.id)?.mergedIntoId ?? null) !== mergedIntoId) {
      await tx.location.update({ where: { id }, data: { mergedIntoId } });
    }
  }

  const rows = await tx.location.findMany({
    where: { source: SOURCE },
    select: { id: true, kind: true, parentId: true, mergedIntoId: true, name: true },
  });
  return buildLocationIndex(rows);
}

async function findCompanySources(tx: Tx, companies: NormalizedCompanyV2[]) {
  const rows = await tx.companySource.findMany({
    where: { source: SOURCE, externalId: { in: companies.map((c) => c.externalCompanyId) } },
    select: { companyId: true, externalId: true, sourceHash: true },
  });
  return new Map(rows.map((row) => [row.externalId, row]));
}

export async function dryRunCompanyBatch(
  tx: Tx,
  companies: NormalizedCompanyV2[],
  report: ImportReport,
  companyIdByExternal: Map<string, bigint>,
  plannedCompanies: Set<string>,
): Promise<void> {
  const sources = await findCompanySources(tx, companies);
  for (const company of companies) {
    const source = sources.get(company.externalCompanyId);
    if (source) {
      report.reusedCompanies += 1;
      companyIdByExternal.set(company.externalCompanyId, source.companyId);
    } else {
      report.createdCompanies += 1;
      plannedCompanies.add(company.externalCompanyId);
    }
  }
}

/** Create/update one batch of companies and their industries inside the caller's transaction. */
export async function importCompanyBatch(
  tx: Tx,
  adminId: bigint,
  companies: NormalizedCompanyV2[],
  report: ImportReport,
  companyIdByExternal: Map<string, bigint>,
): Promise<{ withAssets: number }> {
  const sources = await findCompanySources(tx, companies);
  const fresh = companies.filter((c) => !sources.has(c.externalCompanyId));
  const changed = companies.filter((c) => {
    const source = sources.get(c.externalCompanyId);
    return source != null && source.sourceHash !== c.sourceHash;
  });
  for (const company of companies) {
    const source = sources.get(company.externalCompanyId);
    if (source) companyIdByExternal.set(company.externalCompanyId, source.companyId);
  }
  report.reusedCompanies += companies.length - fresh.length;

  const touched = new Map<string, bigint>();

  if (fresh.length) {
    const candidates = fresh.flatMap((c) =>
      slugCandidates(c.slugBase, 'company', c.externalCompanyId),
    );
    const taken = await tx.company.findMany({
      where: { slug: { in: candidates } },
      select: { slug: true },
    });
    const allocator = new SlugAllocator(taken.map((row) => row.slug));
    const externalBySlug = new Map<string, NormalizedCompanyV2>();
    const data: Prisma.CompanyCreateManyInput[] = fresh.map((c) => {
      const slug = allocator.assign(c.slugBase, 'company', c.externalCompanyId);
      externalBySlug.set(slug, c);
      return {
        name: c.name,
        slug,
        description: c.description,
        websiteUrl: c.websiteUrl,
        headquartersAddress: c.headquartersAddress,
        companySizeMin: c.companySizeMin,
        companySizeMax: c.companySizeMax,
        logoSourceUrl: c.logoSourceUrl ?? null,
        status: 'ACTIVE',
        createdByUserId: adminId,
      };
    });
    const created = await tx.company.createManyAndReturn({
      data,
      select: { id: true, slug: true },
    });
    const sourceRows: Prisma.CompanySourceCreateManyInput[] = [];
    for (const row of created) {
      const company = externalBySlug.get(row.slug)!;
      companyIdByExternal.set(company.externalCompanyId, row.id);
      touched.set(company.externalCompanyId, row.id);
      sourceRows.push({
        companyId: row.id,
        source: SOURCE,
        externalId: company.externalCompanyId,
        sourceUrl: company.sourceUrl,
        sourceHash: company.sourceHash,
        crawledAt: new Date(company.crawledAt),
      });
    }
    await tx.companySource.createMany({ data: sourceRows });
    report.createdCompanies += created.length;
  }

  if (changed.length) {
    const profiles = changed.map((c) => ({
      id: companyIdByExternal.get(c.externalCompanyId)!.toString(),
      name: c.name,
      description: c.description,
      website_url: c.websiteUrl,
      headquarters_address: c.headquartersAddress,
      company_size_min: c.companySizeMin,
      company_size_max: c.companySizeMax,
      logo_source_url: c.logoSourceUrl ?? null,
      source_url: c.sourceUrl,
      source_hash: c.sourceHash,
      crawled_at: c.crawledAt,
    }));
    const json = JSON.stringify(profiles);
    // Slug is never touched; absent incoming values keep what is stored.
    await tx.$executeRaw(Prisma.sql`
      UPDATE public.companies AS company
      SET name = incoming.name,
          description = COALESCE(incoming.description, company.description),
          website_url = COALESCE(incoming.website_url, company.website_url),
          headquarters_address = COALESCE(incoming.headquarters_address, company.headquarters_address),
          company_size_min = COALESCE(incoming.company_size_min, company.company_size_min),
          company_size_max = COALESCE(incoming.company_size_max, company.company_size_max),
          logo_source_url = COALESCE(incoming.logo_source_url, company.logo_source_url)
      FROM jsonb_to_recordset(${json}::jsonb) AS incoming(
        id bigint, name text, description text, website_url text,
        headquarters_address text, company_size_min integer, company_size_max integer,
        logo_source_url text
      )
      WHERE company.id = incoming.id
    `);
    await tx.$executeRaw(Prisma.sql`
      UPDATE public.company_sources AS source
      SET source_url = incoming.source_url,
          source_hash = incoming.source_hash,
          crawled_at = incoming.crawled_at,
          imported_at = now()
      FROM jsonb_to_recordset(${json}::jsonb) AS incoming(
        id bigint, source_url text, source_hash text, crawled_at timestamptz
      )
      WHERE source.company_id = incoming.id
    `);
    for (const c of changed) {
      touched.set(c.externalCompanyId, companyIdByExternal.get(c.externalCompanyId)!);
    }
  }

  if (touched.size) {
    const industryNames = new Map<string, string>();
    const keysByCompany = new Map<bigint, string[]>();
    for (const company of [...fresh, ...changed]) {
      const own = new Map<string, string>();
      labelMap(own, company.industries);
      labelMap(industryNames, own.values());
      keysByCompany.set(touched.get(company.externalCompanyId)!, [...own.keys()]);
    }
    const industryIds = industryNames.size ? await upsertIndustries(tx, industryNames) : new Map();
    await tx.companyIndustry.deleteMany({
      where: { companyId: { in: [...keysByCompany.keys()] } },
    });
    const links: Prisma.CompanyIndustryCreateManyInput[] = [];
    for (const [companyId, keys] of keysByCompany) {
      keys.forEach((key, ordinal) => {
        links.push({
          companyId,
          industryId: industryIds.get(key)!,
          ordinal,
          isPrimary: ordinal === 0,
        });
      });
    }
    if (links.length) await tx.companyIndustry.createMany({ data: links });
  }

  return { withAssets: companies.filter((c) => c.logo || c.cover).length };
}

export interface JobImportContext {
  adminId: bigint;
  companyIdByExternal: Map<string, bigint>;
  /** external category id -> db id (real run) */
  categoryIdByExternal: Map<number, bigint>;
  /** Province/ward lookup; absent when the location list was not downloaded. */
  locations?: LocationIndex;
  closeExpired: boolean;
  now: Date;
}

interface ExistingJob {
  jobId: bigint;
  sourceHash: string;
  currentPublishedVersionId: bigint | null;
  firstPublishedAt: Date | null;
  frozen: boolean;
}

async function findJobSources(tx: Tx, jobs: NormalizedJobV2[]) {
  const rows = await tx.jobSource.findMany({
    where: { source: SOURCE, externalId: { in: jobs.map((j) => j.externalJobId) } },
    select: {
      jobId: true,
      externalId: true,
      sourceHash: true,
      job: {
        select: {
          currentPublishedVersionId: true,
          firstPublishedAt: true,
          status: true,
          deletedAt: true,
        },
      },
    },
  });
  return new Map<string, ExistingJob>(
    rows.map((row) => [
      row.externalId,
      {
        jobId: row.jobId,
        sourceHash: row.sourceHash,
        currentPublishedVersionId: row.job.currentPublishedVersionId,
        firstPublishedAt: row.job.firstPublishedAt,
        frozen: isFrozenJob(row.job),
      },
    ]),
  );
}

function categoryRowCount(
  job: NormalizedJobV2,
  resolve: (externalId: number) => boolean,
): { known: number; unknown: number } {
  let known = 0;
  let unknown = 0;
  for (const p of job.categoryPaths) {
    const ids = [p.l1, p.l2, p.l3];
    const complete = !(p.l3 != null && p.l2 == null);
    if (complete && ids.every((id) => id == null || resolve(id))) known += 1;
    else unknown += 1;
  }
  return { known, unknown };
}

export async function dryRunJobBatch(
  tx: Tx,
  jobs: NormalizedJobV2[],
  ctx: {
    companyIdByExternal: Map<string, bigint>;
    plannedCompanies: Set<string>;
    knownCategoryIds: Set<number> | null;
    closeExpired: boolean;
    now: Date;
  },
  report: ImportReport,
): Promise<void> {
  const sources = await findJobSources(tx, jobs);
  for (const job of jobs) {
    if (
      !ctx.companyIdByExternal.has(job.externalCompanyId) &&
      !ctx.plannedCompanies.has(job.externalCompanyId)
    ) {
      report.skippedNoCompany += 1;
      continue;
    }
    const existing = sources.get(job.externalJobId);
    const action = decideJobAction(
      existing && {
        sourceHash: existing.sourceHash,
        hasPublishedVersion: existing.currentPublishedVersionId != null,
        frozen: existing.frozen,
      },
      job.sourceHash,
    );
    if (action === 'create') report.createdJobs += 1;
    else report.reusedJobs += 1;
    if (action === 'unchanged' || action === 'frozen') report.unchanged += 1;
    else report.newVersions += 1;
    if (action !== 'frozen' && ctx.closeExpired && isExpired(job.deadline, ctx.now))
      report.closed += 1;
    if (ctx.knownCategoryIds) {
      const known = ctx.knownCategoryIds;
      report.unknownCategories += categoryRowCount(job, (id) => known.has(id)).unknown;
    }
  }
}

/**
 * All changes of a batch — jobs, source identity, snapshots, child rows and publication
 * pins — share the caller's transaction.
 */
export async function importJobBatch(
  tx: Tx,
  ctx: JobImportContext,
  jobs: NormalizedJobV2[],
  report: ImportReport,
): Promise<void> {
  interface Planned {
    job: NormalizedJobV2;
    companyId: bigint;
    action: JobAction;
    jobId: bigint;
    existing: ExistingJob | undefined;
  }

  const resolved: { job: NormalizedJobV2; companyId: bigint }[] = [];
  for (const job of jobs) {
    const companyId = ctx.companyIdByExternal.get(job.externalCompanyId);
    if (companyId == null) report.skippedNoCompany += 1;
    else resolved.push({ job, companyId });
  }
  if (!resolved.length) return;

  const sources = await findJobSources(
    tx,
    resolved.map((r) => r.job),
  );

  // 1. Create missing jobs (slug unique per company, assigned once).
  const fresh = resolved.filter((r) => !sources.has(r.job.externalJobId));
  const createdJobIds = new Map<string, bigint>();
  if (fresh.length) {
    const byCompany = new Map<bigint, string[]>();
    for (const { job, companyId } of fresh) {
      const list = byCompany.get(companyId) ?? [];
      list.push(...slugCandidates(job.slugBase, 'job', job.externalJobId));
      byCompany.set(companyId, list);
    }
    const taken = await tx.job.findMany({
      where: {
        OR: [...byCompany].map(([companyId, slugs]) => ({ companyId, slug: { in: slugs } })),
      },
      select: { companyId: true, slug: true },
    });
    const allocators = new Map<bigint, SlugAllocator>();
    for (const companyId of byCompany.keys()) {
      allocators.set(
        companyId,
        new SlugAllocator(
          taken.filter((row) => row.companyId === companyId).map((row) => row.slug),
        ),
      );
    }
    const externalBySlugKey = new Map<string, string>();
    const data: Prisma.JobCreateManyInput[] = fresh.map(({ job, companyId }) => {
      const slug = allocators.get(companyId)!.assign(job.slugBase, 'job', job.externalJobId);
      externalBySlugKey.set(`${companyId}:${slug}`, job.externalJobId);
      return { companyId, createdByUserId: ctx.adminId, slug, status: 'DRAFT' };
    });
    const created = await tx.job.createManyAndReturn({
      data,
      select: { id: true, companyId: true, slug: true },
    });
    for (const row of created) {
      createdJobIds.set(externalBySlugKey.get(`${row.companyId}:${row.slug}`)!, row.id);
    }
    report.createdJobs += created.length;
    await tx.jobSource.createMany({
      data: fresh.map(({ job }) => ({
        jobId: createdJobIds.get(job.externalJobId)!,
        source: SOURCE,
        externalId: job.externalJobId,
        sourceUrl: job.sourceUrl,
        sourceHash: job.sourceHash,
        crawledAt: new Date(job.crawledAt),
      })),
    });
  }
  report.reusedJobs += resolved.length - fresh.length;

  const planned: Planned[] = resolved.map(({ job, companyId }) => {
    const existing = sources.get(job.externalJobId);
    const action = decideJobAction(
      existing && {
        sourceHash: existing.sourceHash,
        hasPublishedVersion: existing.currentPublishedVersionId != null,
        frozen: existing.frozen,
      },
      job.sourceHash,
    );
    return {
      job,
      companyId,
      action,
      jobId: existing?.jobId ?? createdJobIds.get(job.externalJobId)!,
      existing,
    };
  });

  // 2. Bump source rows of existing jobs (hash/url change only matters for new versions).
  const existingRows = planned
    .filter((p) => p.existing && p.action !== 'frozen')
    .map((p) => ({
      id: p.jobId.toString(),
      source_url: p.job.sourceUrl,
      source_hash: p.job.sourceHash,
      crawled_at: p.job.crawledAt,
    }));
  if (existingRows.length) {
    await tx.$executeRaw(Prisma.sql`
      UPDATE public.job_sources AS source
      SET source_url = incoming.source_url,
          source_hash = incoming.source_hash,
          crawled_at = incoming.crawled_at,
          imported_at = now()
      FROM jsonb_to_recordset(${JSON.stringify(existingRows)}::jsonb) AS incoming(
        id bigint, source_url text, source_hash text, crawled_at timestamptz
      )
      WHERE source.job_id = incoming.id
    `);
  }

  const unchanged = planned.filter((p) => p.action === 'unchanged');
  const frozen = planned.filter((p) => p.action === 'frozen');
  const changed = planned.filter((p) => p.action === 'create' || p.action === 'new-version');
  report.unchanged += unchanged.length + frozen.length;

  // 3. New immutable snapshots for created/changed jobs.
  const existingChangedIds = changed.filter((p) => p.existing).map((p) => p.jobId);
  const latest = existingChangedIds.length
    ? await tx.jobVersion.groupBy({
        by: ['jobId'],
        where: { jobId: { in: existingChangedIds } },
        _max: { versionNo: true },
      })
    : [];
  const latestByJob = new Map(latest.map((row) => [row.jobId, row._max.versionNo ?? 0]));
  const versionData: Prisma.JobVersionCreateManyInput[] = changed.map(({ job, jobId }) => ({
    jobId,
    versionNo: (latestByJob.get(jobId) ?? 0) + 1,
    versionStatus: 'DRAFT',
    title: job.title,
    summary: null,
    description: job.description,
    responsibilities: null,
    requirements: job.requirements,
    benefits: job.benefits,
    employmentType: job.employmentType,
    workplaceType: job.workplaceType,
    experienceMinMonths: job.experienceMinMonths,
    experienceMaxMonths: job.experienceMaxMonths,
    educationMinDegree: job.educationMinDegree,
    salaryMin: job.salaryMin,
    salaryMax: job.salaryMax,
    salaryCurrency: job.salaryCurrency,
    seniorityLevel: job.seniorityLevel,
    seniorityLabel: job.seniorityLabel,
    openings: job.openings,
    genderRequirement: job.genderRequirement,
    ageMin: job.ageMin,
    ageMax: job.ageMax,
    requirementTags: job.requirementTags,
    salaryNegotiable: job.salaryNegotiable,
    salaryPeriod: job.salaryPeriod,
    salaryBasis: job.salaryBasis,
    workingTime: job.workingTime,
    howToApply: job.howToApply,
    managementExperienceMonths: job.managementExperienceMonths,
    applicationDeadline: job.deadline ? new Date(job.deadline) : null,
    createdByUserId: ctx.adminId,
    publishedAt: job.postedAt ? new Date(job.postedAt) : ctx.now,
  }));
  const versions = versionData.length
    ? await tx.jobVersion.createManyAndReturn({
        data: versionData,
        select: { id: true, jobId: true, publishedAt: true },
      })
    : [];
  const versionByJob = new Map(versions.map((row) => [row.jobId, row]));

  // 4. Child rows of the new versions.
  const industryNames = new Map<string, string>();
  const skillNames = new Map<string, string>();
  const benefitNames = new Map<string, string>();
  for (const { job } of changed) {
    labelMap(industryNames, job.industries);
    labelMap(
      skillNames,
      job.skills.map((s) => s.name),
    );
    labelMap(
      benefitNames,
      job.benefitTags.map((b) => b.name),
    );
  }
  const industryIds = industryNames.size ? await upsertIndustries(tx, industryNames) : new Map();
  const skillIds = skillNames.size ? await upsertSkills(tx, skillNames) : new Map();
  const benefitIds = benefitNames.size ? await upsertBenefitTags(tx, benefitNames) : new Map();
  report.skillsUpserted += skillIds.size;

  const locations: Prisma.JobVersionLocationCreateManyInput[] = [];
  const categories: Prisma.JobVersionCategoryCreateManyInput[] = [];
  const industries: Prisma.JobVersionIndustryCreateManyInput[] = [];
  const benefits: Prisma.JobVersionBenefitTagCreateManyInput[] = [];
  const skills: Prisma.JobVersionSkillCreateManyInput[] = [];
  for (const { job, jobId } of changed) {
    const jobVersionId = versionByJob.get(jobId)!.id;
    job.locations.forEach((location, ordinal) => {
      const ids = ctx.locations
        ? resolveLocationIds(ctx.locations, location.region, location.ward)
        : { provinceId: null, wardId: null };
      locations.push({ jobVersionId, ordinal, ...location, ...ids });
    });
    job.categoryPaths.forEach((p, ordinal) => {
      const level1 = ctx.categoryIdByExternal.get(p.l1);
      const level2 = p.l2 == null ? null : (ctx.categoryIdByExternal.get(p.l2) ?? undefined);
      const level3 = p.l3 == null ? null : (ctx.categoryIdByExternal.get(p.l3) ?? undefined);
      const incomplete = p.l3 != null && p.l2 == null;
      if (level1 == null || level2 === undefined || level3 === undefined || incomplete) {
        report.unknownCategories += 1;
        return;
      }
      categories.push({
        jobVersionId,
        ordinal,
        level1CategoryId: level1,
        level2CategoryId: level2,
        level3CategoryId: level3,
      });
    });
    const seenIndustries = new Set<bigint>();
    job.industries.forEach((name, ordinal) => {
      const industryId = industryIds.get(normalizedKey(name));
      if (industryId == null || seenIndustries.has(industryId)) return;
      seenIndustries.add(industryId);
      industries.push({ jobVersionId, industryId, ordinal });
    });
    const seenBenefits = new Set<string>();
    job.benefitTags.forEach((tag, ordinal) => {
      const benefitTagId = benefitIds.get(normalizedKey(tag.name));
      if (benefitTagId == null || seenBenefits.has(`${benefitTagId}:${tag.kind}`)) return;
      seenBenefits.add(`${benefitTagId}:${tag.kind}`);
      benefits.push({ jobVersionId, benefitTagId, kind: tag.kind, ordinal });
    });
    const seenSkills = new Set<bigint>();
    for (const skill of job.skills) {
      const skillId = skillIds.get(normalizedKey(skill.name));
      if (skillId == null || seenSkills.has(skillId)) continue;
      seenSkills.add(skillId);
      skills.push({
        jobVersionId,
        skillId,
        isRequired: skill.isRequired,
        importance: 3,
        weight: 1,
      });
    }
  }
  for (const part of chunk(locations, 2000)) await tx.jobVersionLocation.createMany({ data: part });
  for (const part of chunk(categories, 2000))
    await tx.jobVersionCategory.createMany({ data: part });
  for (const part of chunk(industries, 2000))
    await tx.jobVersionIndustry.createMany({ data: part });
  for (const part of chunk(benefits, 2000))
    await tx.jobVersionBenefitTag.createMany({ data: part });
  for (const part of chunk(skills, 2000)) await tx.jobVersionSkill.createMany({ data: part });

  // 5. Publish: only the new DRAFT rows change; existing snapshots are never edited.
  if (versions.length) {
    await tx.jobVersion.updateMany({
      where: { id: { in: versions.map((row) => row.id) }, versionStatus: 'DRAFT' },
      data: { versionStatus: 'PUBLISHED' },
    });
    const pins = changed.map(({ job, jobId }) => {
      const version = versionByJob.get(jobId)!;
      return {
        id: jobId.toString(),
        version_id: version.id.toString(),
        published_at: version.publishedAt,
        closed: ctx.closeExpired && isExpired(job.deadline, ctx.now),
      };
    });
    // Moderated, closed or deleted jobs are excluded here as well (race-safe); deleted_at is
    // never cleared by the importer.
    await tx.$executeRaw(Prisma.sql`
      UPDATE public.jobs AS job
      SET current_published_version_id = incoming.version_id,
          first_published_at = COALESCE(job.first_published_at, incoming.published_at),
          status = CASE WHEN incoming.closed THEN 'CLOSED' ELSE 'PUBLISHED' END,
          closed_at = CASE WHEN incoming.closed THEN CURRENT_TIMESTAMP ELSE NULL END
      FROM jsonb_to_recordset(${JSON.stringify(pins)}::jsonb) AS incoming(
        id bigint, version_id bigint, published_at timestamptz, closed boolean
      )
      WHERE job.id = incoming.id
        AND job.deleted_at IS NULL
        AND job.status NOT IN (${Prisma.join(FROZEN_JOB_STATUSES)})
    `);
    report.newVersions += versions.length;
  }

  // 6. --close-expired closes expired unchanged jobs. Only PUBLISHED jobs are touched; a CLOSED
  // job is never republished here (the importer cannot tell its own auto-close from a manual one).
  if (ctx.closeExpired) {
    const expiredIds = unchanged
      .filter(({ job }) => isExpired(job.deadline, ctx.now))
      .map(({ jobId }) => jobId);
    if (expiredIds.length) {
      await tx.job.updateMany({
        where: { id: { in: expiredIds }, status: 'PUBLISHED', deletedAt: null },
        data: { status: 'CLOSED', closedAt: ctx.now },
      });
    }
    report.closed += planned.filter(
      (p) => p.action !== 'frozen' && isExpired(p.job.deadline, ctx.now),
    ).length;
  }
}
