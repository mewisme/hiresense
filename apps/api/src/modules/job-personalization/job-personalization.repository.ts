import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  publicJobsFromSql,
  publicJobsWhereSql,
  type JobFacetsFilters,
} from '../jobs/repositories/public-jobs-sql';
import {
  publicJobCompanyInclude,
  publicJobVersionInclude,
} from '../jobs/repositories/public-job-version.include';
import { SOFT_SKILL_CATEGORY_CODE } from '../skills/skill-kind';
import {
  MAX_CATEGORIES_PER_SEARCH,
  MIN_CATEGORY_SHARE,
  SCORE_WEIGHTS,
  SIGNAL_RETENTION_MS,
  behaviorDecay,
  buildRolePattern,
  type BehaviorKind,
  type ScoreComponents,
} from './job-personalization.policy';

const publicVersionWithJobInclude = {
  ...publicJobVersionInclude,
  job: { include: publicJobCompanyInclude },
} satisfies Prisma.JobVersionInclude;

export type PublicVersionWithJob = Prisma.JobVersionGetPayload<{
  include: typeof publicVersionWithJobInclude;
}>;

/**
 * An interactive transaction owns one connection. Prisma queries are lazy, so
 * awaiting them in order avoids concurrent queries on that connection.
 */
export async function inSequence<T extends readonly PromiseLike<unknown>[]>(
  queries: readonly [...T],
): Promise<{ [K in keyof T]: Awaited<T[K]> }> {
  const results: unknown[] = [];
  for (const query of queries) results.push(await query);
  return results as { [K in keyof T]: Awaited<T[K]> };
}

export type DbClient = PrismaService | Prisma.TransactionClient;

export interface CvSignals {
  /** Canonical, active, hard skill IDs unioned across every current CV. */
  skillIds: Set<bigint>;
  roleTitles: string[];
  /** Current CV versions whose latest parse is not terminal yet. */
  pendingCvCount: number;
}

export interface InterestTargets {
  skills: Map<string, Map<BehaviorKind, number>>;
  categories: Map<string, Map<BehaviorKind, number>>;
}

export interface RankingInput {
  now: Date;
  filters: JobFacetsFilters;
  skillIds: bigint[];
  rolePhrases: string[];
  places: string[];
  countryCode: string | null;
  experienceMonths: number | null;
  interests: InterestTargets;
  offset: number;
  limit: number;
}

export interface RankedRow extends ScoreComponents {
  versionId: bigint;
  score: number;
  maxScore: number;
}

interface RankedSqlRow {
  version_id: bigint;
  score: number;
  max_score: number;
  matched: number;
  coverage: number;
  role: boolean;
  loc: boolean;
  exp: boolean;
  search_d: number;
  saved_d: number;
  applied_d: number;
}

type SkillRef = {
  id: bigint;
  isActive: boolean;
  category: { code: string } | null;
  canonical: {
    id: bigint;
    isActive: boolean;
    category: { code: string } | null;
  } | null;
};

/** Canonical active hard skill id, or null. */
export function resolveHardSkillId(skill: SkillRef): bigint | null {
  const target = skill.canonical ?? skill;
  if (!target.isActive) return null;
  if (target.category?.code === SOFT_SKILL_CATEGORY_CODE) return null;
  return target.id;
}

const SKILL_REF_SELECT = {
  id: true,
  isActive: true,
  category: { select: { code: true } },
  canonical: {
    select: {
      id: true,
      isActive: true,
      category: { select: { code: true } },
    },
  },
} satisfies Prisma.SkillSelect;

const normSql = (column: Prisma.Sql) =>
  Prisma.sql`lower(regexp_replace(btrim(normalize(${column}, NFKC)), '\\s+', ' ', 'g'))`;

function setInterest(
  map: Map<string, Map<BehaviorKind, number>>,
  id: bigint,
  kind: BehaviorKind,
  decay: number,
) {
  const key = id.toString();
  const byKind = map.get(key) ?? new Map<BehaviorKind, number>();
  byKind.set(kind, Math.max(byKind.get(kind) ?? 0, decay));
  map.set(key, byKind);
}

function flatten(map: Map<string, Map<BehaviorKind, number>>) {
  const kinds: string[] = [];
  const ids: string[] = [];
  const decays: number[] = [];
  for (const [id, byKind] of map)
    for (const [kind, decay] of byKind) {
      kinds.push(kind);
      ids.push(id);
      decays.push(decay);
    }
  return { kinds, ids, decays };
}

@Injectable()
export class JobPersonalizationRepository {
  /** Serializes preference writes/search recording for one candidate. */
  async lockCandidate(db: DbClient, candidateId: bigint): Promise<void> {
    await db.$queryRaw`SELECT id FROM candidate_profiles WHERE id = ${candidateId} FOR UPDATE`;
  }

  findActivityState(db: DbClient, candidateId: bigint) {
    return db.candidateProfile.findUniqueOrThrow({
      where: { id: candidateId },
      select: {
        jobActivityLearningEnabled: true,
        jobActivityResetAt: true,
      },
    });
  }

  async loadCvSignals(db: DbClient, candidateId: bigint): Promise<CvSignals> {
    const resumes = await db.resume.findMany({
      where: {
        candidateProfileId: candidateId,
        deletedAt: null,
        currentVersionId: { not: null },
      },
      select: { id: true, currentVersionId: true },
    });
    const empty: CvSignals = {
      skillIds: new Set(),
      roleTitles: [],
      pendingCvCount: 0,
    };
    if (resumes.length === 0) return empty;

    const versions = await db.resumeVersion.findMany({
      where: {
        OR: resumes.map((resume) => ({
          id: resume.currentVersionId!,
          resumeId: resume.id,
        })),
        fileObject: { status: 'ACTIVE', deletedAt: null },
      },
      select: { id: true },
    });
    const versionIds = versions.map((version) => version.id);
    if (versionIds.length === 0) return empty;

    const [latestRuns, latestSucceeded] = await inSequence([
      db.resumeParseRun.findMany({
        where: { resumeVersionId: { in: versionIds } },
        distinct: ['resumeVersionId'],
        orderBy: [
          { resumeVersionId: 'asc' },
          { createdAt: 'desc' },
          { id: 'desc' },
        ],
        select: { resumeVersionId: true, status: true },
      }),
      db.resumeParseRun.findMany({
        where: { resumeVersionId: { in: versionIds }, status: 'SUCCEEDED' },
        distinct: ['resumeVersionId'],
        orderBy: [
          { resumeVersionId: 'asc' },
          { createdAt: 'desc' },
          { id: 'desc' },
        ],
        select: { id: true },
      }),
    ]);
    const latestByVersion = new Map(
      latestRuns.map((run) => [run.resumeVersionId, run.status]),
    );
    const pendingCvCount = versionIds.filter((id) => {
      const status = latestByVersion.get(id);
      return (
        status === undefined || status === 'PENDING' || status === 'PROCESSING'
      );
    }).length;

    const runIds = latestSucceeded.map((run) => run.id);
    if (runIds.length === 0) return { ...empty, pendingCvCount };
    const [skills, experiences] = await inSequence([
      db.resumeSkill.findMany({
        where: { parseRunId: { in: runIds } },
        select: { skill: { select: SKILL_REF_SELECT } },
      }),
      db.resumeExperience.findMany({
        where: { parseRunId: { in: runIds }, jobTitle: { not: null } },
        select: { jobTitle: true },
      }),
    ]);
    const skillIds = new Set<bigint>();
    for (const row of skills) {
      const id = resolveHardSkillId(row.skill);
      if (id !== null) skillIds.add(id);
    }
    return {
      skillIds,
      roleTitles: experiences.map((row) => row.jobTitle!),
      pendingCvCount,
    };
  }

  /** Search/saved/applied interest, decayed by age, inside the activity window. */
  async loadInterestTargets(
    db: DbClient,
    candidateId: bigint,
    now: Date,
    windowStart: Date,
  ): Promise<InterestTargets> {
    const targets: InterestTargets = {
      skills: new Map(),
      categories: new Map(),
    };
    const [signals, saved, applications] = await inSequence([
      db.candidateJobSearchSignal.findMany({
        where: {
          candidateProfileId: candidateId,
          expiresAt: { gt: now },
          lastSearchedAt: { gt: windowStart },
        },
        select: { skillId: true, categoryId: true, lastSearchedAt: true },
      }),
      db.savedJob.findMany({
        where: {
          candidateProfileId: candidateId,
          savedAt: { gt: windowStart },
          job: {
            deletedAt: null,
            currentPublishedVersionId: { not: null },
            company: { status: 'ACTIVE', deletedAt: null },
          },
        },
        select: {
          savedAt: true,
          job: { select: { currentPublishedVersionId: true } },
        },
      }),
      db.application.findMany({
        where: {
          candidateProfileId: candidateId,
          withdrawnAt: null,
          appliedAt: { gt: windowStart },
          job: {
            deletedAt: null,
            company: { status: 'ACTIVE', deletedAt: null },
          },
        },
        select: { appliedAt: true, jobVersionId: true },
      }),
    ]);

    for (const signal of signals) {
      const decay = behaviorDecay(signal.lastSearchedAt, now);
      if (signal.skillId !== null)
        setInterest(targets.skills, signal.skillId, 'SEARCH', decay);
      if (signal.categoryId !== null)
        setInterest(targets.categories, signal.categoryId, 'SEARCH', decay);
    }

    const sources: Array<{
      versionId: bigint;
      kind: BehaviorKind;
      at: Date;
    }> = [
      ...saved.map((row) => ({
        versionId: row.job.currentPublishedVersionId!,
        kind: 'SAVED' as const,
        at: row.savedAt,
      })),
      ...applications.map((row) => ({
        versionId: row.jobVersionId,
        kind: 'APPLIED' as const,
        at: row.appliedAt,
      })),
    ];
    if (sources.length === 0) return targets;

    const versionIds = [...new Set(sources.map((source) => source.versionId))];
    const [skillRows, categoryRows] = await inSequence([
      db.jobVersionSkill.findMany({
        where: { jobVersionId: { in: versionIds } },
        select: { jobVersionId: true, skill: { select: SKILL_REF_SELECT } },
      }),
      db.jobVersionCategory.findMany({
        where: { jobVersionId: { in: versionIds } },
        select: {
          jobVersionId: true,
          level1CategoryId: true,
          level2CategoryId: true,
          level3CategoryId: true,
        },
      }),
    ]);
    const skillsByVersion = new Map<bigint, Set<bigint>>();
    for (const row of skillRows) {
      const id = resolveHardSkillId(row.skill);
      if (id === null) continue;
      const set = skillsByVersion.get(row.jobVersionId) ?? new Set<bigint>();
      set.add(id);
      skillsByVersion.set(row.jobVersionId, set);
    }
    const categoriesByVersion = new Map<bigint, Set<bigint>>();
    for (const row of categoryRows) {
      const set =
        categoriesByVersion.get(row.jobVersionId) ?? new Set<bigint>();
      set.add(row.level1CategoryId);
      if (row.level2CategoryId !== null) set.add(row.level2CategoryId);
      if (row.level3CategoryId !== null) set.add(row.level3CategoryId);
      categoriesByVersion.set(row.jobVersionId, set);
    }
    for (const source of sources) {
      const decay = behaviorDecay(source.at, now);
      for (const id of skillsByVersion.get(source.versionId) ?? [])
        setInterest(targets.skills, id, source.kind, decay);
      for (const id of categoriesByVersion.get(source.versionId) ?? [])
        setInterest(targets.categories, id, source.kind, decay);
    }
    return targets;
  }

  async countEligible(
    db: DbClient,
    now: Date,
    filters: JobFacetsFilters,
  ): Promise<number> {
    const rows = await db.$queryRaw<Array<{ count: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS count
      ${publicJobsFromSql}
      ${publicJobsWhereSql(now, filters, null)}
    `);
    return rows[0]?.count ?? 0;
  }

  /** Scores every eligible current version, then orders and pages in SQL. */
  async rankPage(db: DbClient, input: RankingInput): Promise<RankedRow[]> {
    const { now, filters } = input;
    const skillInterest = flatten(input.interests.skills);
    const categoryInterest = flatten(input.interests.categories);
    const rolePatterns = input.rolePhrases.map(buildRolePattern);
    const titleNorm = normSql(Prisma.sql`e.title`);

    const roleExpr =
      rolePatterns.length > 0
        ? Prisma.sql`(${titleNorm} ~ ANY(${rolePatterns}::text[]))`
        : Prisma.sql`FALSE`;
    const expExpr =
      input.experienceMonths !== null
        ? Prisma.sql`(
            (e.exp_min IS NOT NULL OR e.exp_max IS NOT NULL)
            AND (e.exp_min IS NULL OR e.exp_min <= ${input.experienceMonths}::int)
            AND (e.exp_max IS NULL OR ${input.experienceMonths}::int <= e.exp_max)
          )`
        : Prisma.sql`FALSE`;

    const rows = await db.$queryRaw<RankedSqlRow[]>(Prisma.sql`
      WITH eligible AS (
        SELECT jv.id AS version_id, jv.published_at, jv.created_at, jv.title,
               jv.experience_min_months AS exp_min,
               jv.experience_max_months AS exp_max
        ${publicJobsFromSql}
        ${publicJobsWhereSql(now, filters, null)}
      ),
      cand_skills AS (
        SELECT DISTINCT x::bigint AS skill_id
        FROM unnest(${input.skillIds.map(String)}::text[]) AS x
      ),
      job_skills AS (
        SELECT e.version_id, cs.id AS skill_id,
               MAX(jvs.weight * CASE WHEN jvs.is_required THEN 2 ELSE 1 END) AS w
        FROM eligible e
        JOIN job_version_skills jvs ON jvs.job_version_id = e.version_id
        JOIN skills s ON s.id = jvs.skill_id
        JOIN skills cs ON cs.id = COALESCE(s.canonical_skill_id, s.id) AND cs.is_active = TRUE
        LEFT JOIN skill_categories sc ON sc.id = cs.category_id
        WHERE sc.code IS NULL OR sc.code <> ${SOFT_SKILL_CATEGORY_CODE}
        GROUP BY e.version_id, cs.id
      ),
      skill_score AS (
        SELECT js.version_id,
               COUNT(*) FILTER (WHERE cs.skill_id IS NOT NULL)::int AS matched,
               (COALESCE(SUM(js.w) FILTER (WHERE cs.skill_id IS NOT NULL), 0)
                 / NULLIF(SUM(js.w), 0))::float8 AS coverage
        FROM job_skills js
        LEFT JOIN cand_skills cs ON cs.skill_id = js.skill_id
        GROUP BY js.version_id
      ),
      job_cats AS (
        SELECT DISTINCT e.version_id, c.category_id
        FROM eligible e
        JOIN job_version_categories jvc ON jvc.job_version_id = e.version_id
        CROSS JOIN LATERAL (VALUES
          (jvc.level1_category_id), (jvc.level2_category_id), (jvc.level3_category_id)
        ) AS c(category_id)
        WHERE c.category_id IS NOT NULL
      ),
      loc_hits AS (
        ${
          input.places.length > 0
            ? Prisma.sql`SELECT DISTINCT e.version_id
              FROM eligible e
              JOIN job_version_locations jvl ON jvl.job_version_id = e.version_id
              WHERE (
                ${normSql(Prisma.sql`jvl.city`)} = ANY(${input.places}::text[])
                OR ${normSql(Prisma.sql`jvl.region`)} = ANY(${input.places}::text[])
                OR ${normSql(Prisma.sql`jvl.display_name`)} = ANY(${input.places}::text[])
              )
              AND (
                ${input.countryCode}::text IS NULL
                OR jvl.country_code IS NULL
                OR upper(jvl.country_code) = ${input.countryCode}::text
              )`
            : Prisma.sql`SELECT NULL::bigint AS version_id WHERE FALSE`
        }
      ),
      skill_interest AS (
        SELECT t.kind, t.id::bigint AS skill_id, t.decay
        FROM unnest(${skillInterest.kinds}::text[], ${skillInterest.ids}::text[], ${skillInterest.decays}::float8[])
          AS t(kind, id, decay)
      ),
      cat_interest AS (
        SELECT t.kind, t.id::bigint AS category_id, t.decay
        FROM unnest(${categoryInterest.kinds}::text[], ${categoryInterest.ids}::text[], ${categoryInterest.decays}::float8[])
          AS t(kind, id, decay)
      ),
      hits AS (
        SELECT js.version_id, si.kind, si.decay
        FROM job_skills js JOIN skill_interest si ON si.skill_id = js.skill_id
        UNION ALL
        SELECT jc.version_id, ci.kind, ci.decay
        FROM job_cats jc JOIN cat_interest ci ON ci.category_id = jc.category_id
      ),
      behavior AS (
        SELECT version_id,
               MAX(decay) FILTER (WHERE kind = 'SEARCH') AS search_d,
               MAX(decay) FILTER (WHERE kind = 'SAVED') AS saved_d,
               MAX(decay) FILTER (WHERE kind = 'APPLIED') AS applied_d
        FROM hits
        GROUP BY version_id
      ),
      scored AS (
        SELECT e.version_id, e.published_at, e.created_at,
               COALESCE(ss.matched, 0) AS matched,
               COALESCE(ss.coverage, 0)::float8 AS coverage,
               ${roleExpr} AS role,
               (lh.version_id IS NOT NULL) AS loc,
               ${expExpr} AS exp,
               COALESCE(b.search_d, 0)::float8 AS search_d,
               COALESCE(b.saved_d, 0)::float8 AS saved_d,
               COALESCE(b.applied_d, 0)::float8 AS applied_d
        FROM eligible e
        LEFT JOIN skill_score ss ON ss.version_id = e.version_id
        LEFT JOIN behavior b ON b.version_id = e.version_id
        LEFT JOIN loc_hits lh ON lh.version_id = e.version_id
      ),
      final AS (
        SELECT s.*,
               (${SCORE_WEIGHTS.skills}::float8 * s.coverage
                + CASE WHEN s.role THEN ${SCORE_WEIGHTS.role} ELSE 0 END
                + CASE WHEN s.loc THEN ${SCORE_WEIGHTS.location} ELSE 0 END
                + CASE WHEN s.exp THEN ${SCORE_WEIGHTS.experience} ELSE 0 END
                + ${SCORE_WEIGHTS.search}::float8 * s.search_d
                + ${SCORE_WEIGHTS.saved}::float8 * s.saved_d
                + ${SCORE_WEIGHTS.applied}::float8 * s.applied_d)::float8 AS score
        FROM scored s
      )
      SELECT f.*, MAX(f.score) OVER ()::float8 AS max_score
      FROM final f
      ORDER BY f.score DESC, f.published_at DESC, f.created_at DESC, f.version_id DESC
      LIMIT ${input.limit} OFFSET ${input.offset}
    `);

    return rows.map((row) => ({
      versionId: row.version_id,
      score: row.score,
      maxScore: row.max_score,
      matchedSkillCount: row.matched,
      skills: row.coverage,
      role: row.role,
      location: row.loc,
      experience: row.exp,
      search: row.search_d,
      saved: row.saved_d,
      applied: row.applied_d,
    }));
  }

  /** Public response includes for the given page of current versions. */
  async hydrate(
    db: DbClient,
    versionIds: bigint[],
  ): Promise<PublicVersionWithJob[]> {
    const versions = await db.jobVersion.findMany({
      where: { id: { in: versionIds } },
      include: publicVersionWithJobInclude,
    });
    const byId = new Map(versions.map((version) => [version.id, version]));
    return versionIds.flatMap((id) => {
      const version = byId.get(id);
      return version ? [version] : [];
    });
  }

  /** Deepest category per job path, kept when it covers >= 25% of matches. */
  async deriveSearchCategories(
    db: DbClient,
    now: Date,
    filters: JobFacetsFilters,
  ): Promise<bigint[]> {
    const rows = await db.$queryRaw<Array<{ category_id: bigint }>>(Prisma.sql`
      WITH matched AS (
        SELECT jv.id AS version_id
        ${publicJobsFromSql}
        ${publicJobsWhereSql(now, filters, null)}
      ),
      total AS (SELECT COUNT(*) AS n FROM matched),
      per AS (
        SELECT COALESCE(jvc.level3_category_id, jvc.level2_category_id, jvc.level1_category_id) AS category_id,
               COUNT(DISTINCT m.version_id) AS n
        FROM matched m
        JOIN job_version_categories jvc ON jvc.job_version_id = m.version_id
        GROUP BY 1
      )
      SELECT per.category_id
      FROM per, total
      WHERE per.n::float8 / NULLIF(total.n, 0) >= ${MIN_CATEGORY_SHARE}
      ORDER BY per.n DESC, per.category_id ASC
      LIMIT ${MAX_CATEGORIES_PER_SEARCH}
    `);
    return rows.map((row) => row.category_id);
  }

  async upsertSearchSignals(
    db: DbClient,
    candidateId: bigint,
    targets: { skillIds: bigint[]; categoryIds: bigint[] },
    searchedAt: Date,
  ): Promise<void> {
    const expiresAt = new Date(searchedAt.getTime() + SIGNAL_RETENTION_MS);
    for (const categoryId of targets.categoryIds)
      await db.$executeRaw`
        INSERT INTO candidate_job_search_signals
          (candidate_profile_id, category_id, last_searched_at, expires_at)
        VALUES (${candidateId}, ${categoryId}, ${searchedAt}, ${expiresAt})
        ON CONFLICT ON CONSTRAINT candidate_job_search_signals_category_uq
        DO UPDATE SET
          last_searched_at = GREATEST(candidate_job_search_signals.last_searched_at, EXCLUDED.last_searched_at),
          expires_at = GREATEST(candidate_job_search_signals.expires_at, EXCLUDED.expires_at)`;
    for (const skillId of targets.skillIds)
      await db.$executeRaw`
        INSERT INTO candidate_job_search_signals
          (candidate_profile_id, skill_id, last_searched_at, expires_at)
        VALUES (${candidateId}, ${skillId}, ${searchedAt}, ${expiresAt})
        ON CONFLICT ON CONSTRAINT candidate_job_search_signals_skill_uq
        DO UPDATE SET
          last_searched_at = GREATEST(candidate_job_search_signals.last_searched_at, EXCLUDED.last_searched_at),
          expires_at = GREATEST(candidate_job_search_signals.expires_at, EXCLUDED.expires_at)`;
  }

  deleteSearchSignals(db: DbClient, candidateId: bigint) {
    return db.candidateJobSearchSignal.deleteMany({
      where: { candidateProfileId: candidateId },
    });
  }

  setActivityState(
    db: DbClient,
    candidateId: bigint,
    data: { jobActivityLearningEnabled?: boolean; jobActivityResetAt: Date },
  ) {
    return db.candidateProfile.update({
      where: { id: candidateId },
      data,
      select: {
        jobActivityLearningEnabled: true,
        jobActivityResetAt: true,
      },
    });
  }

  async findIndustryIds(db: DbClient, publicIds: string[]) {
    const rows = await db.industry.findMany({
      where: { publicId: { in: publicIds } },
      select: { publicId: true },
    });
    return new Set(rows.map((row) => row.publicId));
  }
}
