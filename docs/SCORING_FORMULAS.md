# Scoring and Derived-Value Formulas

Authoritative specification of every computed score and derived value in HireSense: inputs, constants, rounding, pseudocode, edge cases, version identifiers, and verified source locations. Scores are decision support only (see [AI_SYSTEM.md](./AI_SYSTEM.md)), never hiring probabilities.

When code and this document disagree, code is what ran; update this document in the same change.

## 1. Conventions

### Rounding

| Quantity                                            | Rule                                                            | Implementation      |
| --------------------------------------------------- | --------------------------------------------------------------- | ------------------- |
| Percentage component scores (skill, semantic skill) | `Decimal.toDecimalPlaces(2)` (2 dp)                             | Prisma `Decimal`    |
| Percentage ratio scores (experience, education)     | `Math.round(x * 10000) / 100` (2 dp, `.5` rounds up)            | JavaScript `number` |
| Weighted component contribution (`weightedScore`)   | `toDecimalPlaces(6)` (6 dp)                                     | Prisma `Decimal`    |
| Effective weight (stored in details)                | `toDecimalPlaces(6)`; unrounded weight computes `weightedScore` | Prisma `Decimal`    |
| Overall score                                       | Sum of 6 dp `weightedScore` values, then `toDecimalPlaces(2)`   | Prisma `Decimal`    |
| Semantic normalized score                           | `Math.round(clamp(similarity, 0, 1) * 10000) / 100`             | JavaScript `number` |

### `null` vs `0` and Renormalization

- `null` means undetermined or inapplicable (`UNKNOWN`, `UNAVAILABLE`, `NOT_APPLICABLE`), never silently converted to `0`. A real zero (`MISSING`) is a determined result.
- Combiners exclude `null` components and renormalize remaining weights: `effective = configured / scoredWeightTotal`, so scored effective weights always sum to `1`.

### Change Policy & Identifiers

Never mutate an existing formula's semantics or an already-used `ai_pipeline_versions.config` row in place. Bump the formula identifier and insert a new `ai_pipeline_versions` row instead.

| Identifier                                                                                     | Kind                   | Source                                                                                     |
| ---------------------------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------ |
| `skill-weighted-exact-v1`                                                                      | Component formula      | `apps/api/src/modules/matching/services/baseline-skill-matching.service.ts:5`              |
| `experience-minimum-v1`                                                                        | Component formula      | `apps/api/src/modules/matching/services/baseline-experience-matching.service.ts:3`         |
| `education-minimum-degree-v1`                                                                  | Component formula      | `apps/api/src/modules/matching/services/baseline-education-matching.service.ts:3`          |
| `skill-semantic-cosine-v1`                                                                     | Component formula      | `apps/api/src/modules/matching/services/application-semantic-skill-matching.service.ts:22` |
| `weighted-components-v1`                                                                       | Combiner               | `apps/api/src/modules/matching/services/baseline-overall-matching.service.ts:4`            |
| `hybrid-weighted-components-v3` (legacy: `v2`)                                                 | Hybrid combiner        | `apps/api/src/modules/matching/services/application-hybrid-matching.service.ts:35,41`      |
| `grounded-recommendations-v1`                                                                  | Recommendation policy  | `apps/api/src/modules/recommendations/recommendation-ranking.ts:7`                         |
| `matching-baseline-v1`, `matching-semantic-v1`, `matching-semantic-v1.1`, `matching-hybrid-v2` | Pipeline codes         | `apps/api/prisma/migrations/20261110000000_baseline/migration.sql`                         |
| `matching-hybrid-v3`                                                                           | Active hybrid pipeline | `apps/api/prisma/migrations/20261116000002_hybrid_matching_v3_not_required/migration.sql`  |

Only `matching-hybrid-v3` produces an application's current match result (`20261115000001_audit_hybrid_current_policy`).

---

## 2. Matching Formulas

### 2.1 Exact Skill Score — `skill-weighted-exact-v1`

Source: `apps/api/src/modules/matching/services/baseline-skill-matching.service.ts`.

- **Inputs**: Job version skill requirements (`skillId`, `isRequired`, `importance`, `weight: Decimal(7,6)` default `1.000000`) and parsed `resumeSkills` keyed by canonical `skillId`. Soft skills (dictionary category `SOFT_SKILL`) are **not** requirements: they live in `job_versions.soft_skills` (display labels), are never scored, and `job_version_skills` rows of that category are ignored by every reader (only rows still referenced by immutable `match_skill_results` remain).
- **Formula**:
  ```text
  for each requirement r:
    matched = resumeSkills has r.skillId
    totalWeight   += r.weight
    matchedWeight += r.weight if matched
  score = 100                                     if totalWeight == 0
  score = round2(matchedWeight / totalWeight * 100) otherwise   # Decimal, 2 dp
  ```
- **Notes**: `importance` is recorded only, not scored. Alias resolution occurs at parse time.

### 2.2 Experience Minimum — `experience-minimum-v1`

Source: `apps/api/src/modules/matching/services/baseline-experience-matching.service.ts`.

- **Inputs**: `requiredMinMonths` (`experienceMinMonths`; `experienceMaxMonths` is recorded only, not scored), parsed `experiences` (`experienceMonths` nullable), optional `summary` (`{ summedMonths, uniqueMonths }` from §2.7).
- **Formula**:
  ```text
  quantified     = entries with experienceMonths != null
  entrySum       = Σ max(0, experienceMonths) over quantified
  known          = summary?.uniqueMonths ?? entrySum
  unknownEntries = len(experiences) - len(quantified)

  if requiredMinMonths is null or <= 0:  score 100,  NOT_REQUIRED
  if known >= requiredMinMonths:         score 100,  MET
  if unknownEntries > 0:                 score null, UNKNOWN
  if known == 0:                         score 0,    MISSING
  else:                                  score round2(known / requiredMinMonths * 100), PARTIAL
  ```
- **Notes**: `MET` precedes `UNKNOWN` so unquantified entries cannot penalize a candidate who already meets the minimum.

### 2.3 Education Minimum — `education-minimum-degree-v1`

Source: `apps/api/src/modules/matching/services/baseline-education-matching.service.ts:6,68,77`.

- **Degree levels (`EDUCATION_DEGREE_LEVELS`)**: `HIGH_SCHOOL = 1`, `ASSOCIATE = 2`, `BACHELOR = 3`, `MASTER = 4`, `DOCTORATE = 5`.
- **Normalization (`normalizeEducationDegree`)**: NFD-normalize, strip combining marks, `đ → d`, lowercase, replace `_ / | , ;` with space, collapse whitespace. Match exact code or test `DEGREE_PATTERNS` in order `DOCTORATE → MASTER → BACHELOR → ASSOCIATE → HIGH_SCHOOL`; no match → `null`. (Shared with `degreeLevelFor` in §3.3.)
- **Formula**:
  ```text
  if required is null:                                      score 100,  NOT_REQUIRED
  if highestLevel != null and highestLevel >= requiredLevel: score 100, MET
  if len(normalized) == 0 and unknown > 0:                  score null, UNKNOWN
  if highestLevel is null:                                  score 0,    MISSING
  else:                                                     score round2(highestLevel / requiredLevel * 100), PARTIAL
  ```
- **Notes**: `fieldOfStudy` and institution are evidence only, not scored.

### 2.4 Weighted Combiner — `weighted-components-v1`

Source: `apps/api/src/modules/matching/services/baseline-overall-matching.service.ts`.

- **Config rules**: Every configured weight is a finite number in `[0, 1]`; zero weights are dropped; remaining weights must sum **exactly** to `1` (`Decimal` equality).
- **Formula**:
  ```text
  scoredTotal = Σ weight of components with score != null
  for each configured component c:
    effective[c] = 0 if (score == null or scoredTotal == 0) else weight[c] / scoredTotal
    weighted[c]  = null if score == null else round6(score * effective[c])
  overall = null if scoredTotal == 0 else round2(Σ weighted[c])
  status  = UNKNOWN if scoredTotal == 0 else COMPLETE if scoredTotal == configuredTotal else PARTIAL
  ```

### 2.5 Hybrid Overall — `hybrid-weighted-components-v3`

Source: `apps/api/src/modules/matching/services/application-hybrid-matching.service.ts`.

Combines four components via §2.4 with active pipeline `matching-hybrid-v3` weights `SKILL_EXACT 0.45`, `SKILL_SEMANTIC 0.15`, `EXPERIENCE 0.25`, `EDUCATION 0.15`:

| Component        | Score Source   | Status & v3 Behavior                                                                                                |
| ---------------- | -------------- | ------------------------------------------------------------------------------------------------------------------- |
| `SKILL_EXACT`    | §2.1           | `SCORED`; in v3, zero total skill weight → `NOT_APPLICABLE` (`rawScore = null`, `weight = 0`, `notRequired = true`) |
| `SKILL_SEMANTIC` | §2.6 or `null` | `SCORED` / `NOT_APPLICABLE` (no missing exact skills) / `UNKNOWN` / `UNAVAILABLE` (AI down)                         |
| `EXPERIENCE`     | §2.2           | Baseline status; in v3, `NOT_REQUIRED` → `NOT_APPLICABLE` (`rawScore = null`, excluded from overall)                |
| `EDUCATION`      | §2.3           | Baseline status; in v3, `NOT_REQUIRED` → `NOT_APPLICABLE` (`rawScore = null`, excluded from overall)                |

- **Not-required policy (v3)**: Excludes inapplicable components via renormalization instead of awarding free `100`s (legacy `v2` rows remain immutable and readable). If all components are `null`, the run succeeds with `overallScore = null` (`UNKNOWN`, unrankable).
- **Unavailable semantic policy**: Only `EMBEDDINGS_DISABLED` degrades: `SKILL_SEMANTIC` becomes `UNAVAILABLE` (`null`) and remaining weights renormalize (`0.45/0.85 = 0.529412`, `0.25/0.85 = 0.294118`, `0.15/0.85 = 0.176471`, overall `PARTIAL`). `AI_TIMEOUT` and `AI_UNAVAILABLE` are transient: the run retries with a bounded budget (then fails and is recovered by `ai_run_recoveries`) instead of publishing a degraded score. Other errors fail the run. Already stored degraded runs are kept as history.
- **Reconciliation**: Applications still pointing to `matching-hybrid-v2` report `INCOMPATIBLE_PIPELINE` until the reconciler (`enqueueMissingHybridRuns`, batches of 200) or user action produces a `v3` run.

### 2.6 Semantic Skill Score — `skill-semantic-cosine-v1`

Source: `apps/api/src/modules/matching/services/application-semantic-skill-matching.service.ts` and `apps/api/src/infrastructure/embeddings/embedding.repository.ts:162,205,288`.

- Evaluates **only** requirements that were `MISSING` in exact matching (§2.1).
- Evidence set: resume skills (`name. evidence`), experience descriptions, and experience responsibilities.
- SQL cosine similarity: `GREATEST(-1.0, LEAST(1.0, 1.0 - (q.embedding <=> d.embedding)))` (falls back to in-memory `SemanticEvidenceMatcherService` if persisted lookup fails internally without a profile mismatch).
- **Formula**:
  ```text
  similarity      = clamp(cosine(query, bestEvidence), -1, 1)
  status          = MATCHED if similarity >= matchedThreshold
                  = PARTIAL if similarity >= partialThreshold
                  = MISSING otherwise
  normalizedScore = Math.round(clamp(similarity, 0, 1) * 10000) / 100
  semanticScore   = null if Σ weight (scored SEMANTIC results) == 0
                  = round2(Σ(weight * normalizedScore) / Σ(weight))
  ```
- **Config invariants**: `-1 <= partialThreshold < matchedThreshold <= 1`; resolved embedding profile must match pipeline `embeddingProfile` (`provider`, `model`, `revision`, `outputDimension`, `normalized`).

### 2.7 Experience Intervals (Unique & Summed Months)

Sources: `apps/api/src/modules/resume-parsing/utils/resume-experience-summary.util.ts`, `apps/api/src/modules/resume-parsing/extraction/resume-rule-intelligence.ts:243` (`calculateUniqueExperienceMonths`), `apps/api/src/modules/resume-parsing/extraction/resume-experience.ts:338` (`calculateExperienceMonths`).

- Month index: `year * 12 + month - 1` (inclusive: `end - start + 1`).
- Current roles end at `referenceDate`; all ends clamp to `min(rawEnd, referenceDate)`. Entries with missing/invalid dates, `start > referenceDate`, or `end < start` are skipped.
- Sort intervals by `(start, end)` and merge overlapping **or adjacent** intervals (`s <= cur.end + 1`), guaranteeing `unique <= summed`.

### 2.8 Seeded Matching Pipeline Configs

| Code                     | Version | Status   | Key Config                                                                                                                                    |
| ------------------------ | ------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `matching-baseline-v1`   | `1.0.0` | Active   | `skill 0.60, experience 0.25, education 0.15` (`weighted-components-v1`)                                                                      |
| `matching-semantic-v1`   | `1.0.0` | Inactive | `matched 0.80, partial 0.65`                                                                                                                  |
| `matching-semantic-v1.1` | `1.1.0` | Active   | `matched 0.70, partial 0.60`, `BAAI/bge-m3` rev `e1f456861c4ba62db1cf7fc31093d04e66b5040f`, dim `1024`                                        |
| `matching-hybrid-v2`     | `2.0.0` | Inactive | `skill_exact 0.45, skill_semantic 0.15, experience 0.25, education 0.15` (`hybrid-weighted-components-v2`)                                    |
| `matching-hybrid-v3`     | `3.0.0` | Active   | Same weights + `hybrid-weighted-components-v3`, `notRequiredPolicy: exclude-from-overall`, `unavailablePolicy: renormalize-scored-components` |

---

## 3. Resume Parsing & Profile Derived Values (Backend TS)

Implemented in `apps/api/src/modules/resume-parsing/extraction/` (active pipeline `resume-parser-v4.2`, schema `profile-1`). LLMs quote verbatim text only (the CV label `suggestedName` is the single non-quote metadata field and never feeds scoring); all normalized values are computed deterministically by code.

### 3.1 Date Parsing (`resume-date.ts:185,240,266`)

- Supports `YYYY-MM`/`/`/`.`, `MM-YYYY`/`/`/`.`, Vietnamese `tháng M YYYY`, English month names + year, and bare 4-digit years.
- Bare start year → Jan 1; bare end year → Dec 1. Invalid/inverted ranges or future current-ranges are dropped; invalid experience ranges emit `EXPERIENCE_<n>_INVALID_DATE_RANGE` (`resume-experience.ts:152`).
- `dateTokenPrecision`: bare year → `YEAR`, month+year → `MONTH`, full date → `DAY`, current/present token → `null`.

### 3.2 Extraction Confidence Heuristics (Non-Calibrated)

- **Experience (`resume-experience.ts:345`)**: title + company → `0.95`; one → `0.85`; neither → `0.75`.
- **Education (`resume-education.ts:550`)**: institution + degree + field → `0.95`; institution + degree → `0.90`; institution only → `0.80`; degree or field only → `0.75`; none → `0.65`.

### 3.3 Profile-Derived Values (`resume-contacts.ts`, `resume-profile-rules.ts`)

- **Employment type (`employmentTypeFor`, `:72`)** — first case-insensitive match: `INTERNSHIP` (`intern|internship|thực tập|trainee`) → `FREELANCE` (`freelance|tự do`) → `PART_TIME` (`part-?time|bán thời gian`) → `CONTRACT` (`contract|contractor|hợp đồng`) → `VOLUNTEER` (`volunteer|tình nguyện`) → `FULL_TIME` (`full-?time|toàn thời gian`) → `null`.
- **Degree level (`degreeLevelFor`, `:131`)**: Matches §2.3 `normalizeEducationDegree` (`HIGH_SCHOOL`..`DOCTORATE`).
- **GPA (`gpaFor`, `:167`)**: `GPA|CGPA|điểm trung bình` + `x.y/z` or `x.y` → `{ raw, value, scale }`.
- **Contacts & links (`resume-contacts.ts:96,117,172`)**: Lower-cased emails; phones 9–15 digits (`0` + 9 digits → `+84...` E.164); links merged with PDF annotations (`source: TEXT | ANNOTATION | BOTH`, de-duplicated, 12 classified host kinds + `WEBSITE`).
- **Languages (`parseLanguages`, `:262`)**: Detects `\b[ABC][12]\b`, `NATIVE`, and test scores (`IELTS|TOEIC|TOEFL|JLPT|HSK|TOPIK|DELF|DELE|Goethe|TestDaF`).
- **Skill list (`parseSkillList`, `:318`)**: Splits on `, ; | • · ● ▪ ◦` and newlines; drops headings ending with `:` and items > `60` chars (`MAX_SKILL_LENGTH`).
- **Sensitive attributes (`extractSensitive`, `:472`)**: Labelled DOB, gender, marital status, nationality only; never scored or exposed to recruiters.
- **Derived summary (`derive`, `:573`)**: `totalExperienceMonthsSummed`, `totalExperienceMonthsUnique`, `hasOverlappingExperiences` (`summed > unique`), `earliestExperienceStart`, `latestExperienceEnd`, `highestDegreeLevel`, and `careerGaps` (disjoint merged gaps between experiences with `gapMonths >= 6`, `CAREER_GAP_MIN_MONTHS = 6`, informational only).

---

## 4. Candidate Job Recommendations (`grounded-recommendations-v1`)

Source: `apps/api/src/modules/recommendations/recommendation-ranking.ts:7-114`, `recommendation-corpus.service.ts:34`, `candidate-job-recommendations.service.ts:85`.

- **Version**: Policy `grounded-recommendations-v1`, prompt `recommendation-pair-v8`, schema `1`, engine `backend-ts-v1`. No aggregate percentage.
- **Grounding**: An axis is grounded iff it has ≥1 non-empty `RESUME` citation **and** ≥1 non-empty `JOB` citation.
- **Classification (`classifyRecommendation`, `:26`)** on `(role, responsibilities)`:
  ```text
  if either is UNRELATED and grounded:      LOW_RELEVANCE
  if not both grounded:                     INSUFFICIENT_EVIDENCE
  if both DIRECT:                           DIRECT_RELEVANCE
  if both in (DIRECT, TRANSFERABLE):        ADJACENT_RELEVANCE
  else:                                     INSUFFICIENT_EVIDENCE
  ```
- **Lexicographic ordering (`compareAssessedRecommendations`, `:103`)**:
  1. `relevanceBand` desc (`DIRECT_RELEVANCE = 2`, `ADJACENT_RELEVANCE = 1`, else `0`)
  2. `responsibilityRank` desc (grounded `DIRECT = 2`, `TRANSFERABLE = 1`, else `0`)
  3. `roleRank` desc
  4. `domainRank` desc
  5. `contradictedRequiredCount` asc (required requirements with status `CONTRADICTED`)
  6. `retrievalSimilarity` desc (`1.0 - (q.embedding <=> d.embedding)` clamped to `[-1, 1]`)
  7. `publishedAt` desc
  8. `jobVersionId` asc
- **Constants**: `SHORTLIST_SIZE = 50`; `CACHE_MS = 15 * 60 * 1000` (15 min); paging `limit` `1..50` (default `20`), `page >= 1`.

---

## 5. Recruiter Analytics

Source: `apps/api/src/modules/analytics/recruiter-analytics.repository.ts:148-206`.

- **Windows**: `days` ∈ `{7, 30, 90}` (default `30`) in client IANA `timezone` (`startAt` = local midnight of first included calendar day, inclusive; `endAt` = request time, exclusive). Executed directly in PostgreSQL without Valkey caching (`recruiter_company_analytics` DB metric).
- **Cohorts & validity**: Funnel, score bands (`LOW [0,40)`, `MEDIUM [40,60)`, `HIGH [60,80)`, `VERY_HIGH [80,∞)`), and common missing required skills use `applied_at` cohorts and include only succeeded current `matching-hybrid-v3` runs matching the application's job version and latest succeeded parse (all others counted as `unscoredCount`). Hires and processing failures use event/run creation timestamps. Expiring-soon = published jobs with deadline within next 7 × 24h.
- **Stage conversion rate (`:202-206`)**: `reachedCount * 100.0 / total` (`0` when `total = 0`).
- **Median time to stage / hire (`:149,186`)**: `percentile_cont(0.5)` over `EXTRACT(EPOCH FROM (h.created_at - a.applied_at)) / 3600.0` hours (`NULL` if no observations).

---

## 6. Known Limitations

- `experienceMonthsDeclared` (candidate profile), per-skill `minExperienceMonths`, `experienceMaxMonths`, job location, salary, education field of study/institution, and `ResumeProfile` derived fields (§3.3) are **not** matching inputs.
- Semantic thresholds (`0.70` / `0.60`) are tuned to `BAAI/bge-m3`; switching embedding models requires a new semantic pipeline version and re-validated thresholds.

## Personalized Job Discovery (`job-discovery-v1`)

`GET /api/candidates/me/jobs` ranks the **entire** filtered public job set (same eligibility and filters as `GET /api/jobs`, shared SQL in `jobs/repositories/public-jobs-sql.ts`) before pagination. It is rule-based SQL only: no LLM, embedding, or recommendation run, and it is independent of recommendations and `recommendationsOptOut`. The score is internal and never returned; items expose at most two reason codes.

| Component        | Max | Definition                                                                                                                                                                        |
| ---------------- | --: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Skills           |  50 | `50 x coverage`: canonical active hard skills unioned across the profile headline/summary and the latest `SUCCEEDED` parse of every current CV; job skill weight x2 when required |
| Role             |  20 | Distinct `headline` and CV experience titles (>= 3 chars) match the job title as a whole phrase (Unicode word boundaries)                                                         |
| Location         |  10 | Profile city/region equals a job location city/region/display name (country codes must agree when both exist)                                                                     |
| Experience       |   5 | `experienceMonthsDeclared` satisfies every bound the job states                                                                                                                   |
| Search interest  |   5 | `5 x` decay of canonical skill/category search signals matching the job                                                                                                           |
| Saved interest   |   4 | `4 x` decay of bookmarks (current published version) sharing a canonical skill or category                                                                                        |
| Applied interest |   6 | `6 x` decay of non-withdrawn applications (pinned job version) sharing a canonical skill or category                                                                              |

Decay is `max(0, 1 - ageDays/90)` by UTC day; repeated signals use MAX, never SUM. Ordering: `score DESC, published_at DESC, created_at DESC, version id DESC`. Search signals (`candidate_job_search_signals`) hold normalized canonical skill/category IDs only, expire after 90 days (reads ignore expired rows; `JobSearchSignalSweeperService` deletes them hourly in the worker), and are cleared or disabled with `DELETE /history` / `PATCH /preferences` (reset cutoff also hides older bookmarks and applications from learning). Measured on a scratch fixture of 10,000 eligible jobs, 10 CVs, 100 saved jobs and 230 signals, the ranking query took about 145 ms median.
