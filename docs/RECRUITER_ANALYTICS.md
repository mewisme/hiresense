# Recruiter analytics

P14 analytics are company-scoped decision support for active recruiter workflows. They are not candidate scoring decisions and do not mutate recruitment state.

## Metric -> recruiter action

| Metric                               | Decision / action                                                                                                |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Active jobs + expiring-soon jobs     | Keep published openings and deadlines current; close or revise stale openings.                                   |
| Applications received                | Decide whether the current applicant volume needs sourcing, job edits, or review capacity.                       |
| Applications by stage / cohort reach | Identify stage bottlenecks and prioritize job pipelines that need review.                                        |
| Median time-to-stage                 | Identify slow hand-offs or stages that need recruiter attention.                                                 |
| Hires + median time-to-hire          | Evaluate end-to-end recruiting throughput without exposing candidate identity.                                   |
| Match-score bands + unscored count   | Decide whether current Hybrid V2 analysis coverage is sufficient before using score-based prioritization.        |
| Common missing required skills       | Revisit job requirements or sourcing strategy; never auto-reject candidates from aggregate missing-skill counts. |
| Job-intelligence / matching failures | Retry or investigate failed recruiter-facing processing before relying on derived data.                          |

## Authorization and privacy

The endpoint is `GET /api/companies/:companyId/analytics` and requires the global `RECRUITER` role plus an active membership in the requested company. Cross-company IDs fail before analytics queries execute.

Responses contain aggregate counts, percentages, percentiles, skill names from job requirements, and operation failure counts. They do not contain candidate names, contact data, CV text, evidence snippets, resume IDs, application IDs, or individual scores. There is no candidate drilldown from the analytics API.

## Time-window semantics

Supported windows are 7, 30, and 90 calendar days. The client supplies an IANA timezone. The window starts at local midnight on the first included calendar date and ends at request time. `startAt` is inclusive and `endAt` is exclusive for database filtering.

Application funnel, score distribution, and missing-requirement metrics use the cohort whose `applied_at` falls inside the selected window. Hire throughput and processing failures use the event/run creation timestamp inside the same window. Active jobs are a current snapshot at generation time; expiring-soon means a visible published job whose current published version deadline is within the next seven 24-hour periods.

## Ranking validity

Match-score and missing-requirement aggregates only use the application's current match run when it:

- succeeded;
- belongs to the application's current job version;
- uses the active `matching-hybrid-v2` pipeline code;
- references the latest successful parse of the application's resume version.

Anything else is counted as unscored rather than silently mixing stale/incompatible scores into analytics.

## Query and caching policy

Aggregates execute in PostgreSQL and emit the fixed low-cardinality database metric operation `recruiter_company_analytics`. Valkey caching is intentionally disabled unless production traffic/query measurements justify it: these metrics support operational decisions where freshness matters, and caching would add invalidation complexity across jobs, applications, stages, match runs, and AI runs.

A rollback-only reference benchmark on the development PostgreSQL instance used 5,000 synthetic published jobs and 5,000 applications. The cohort stage/funnel aggregate completed in approximately 5.42 ms and the active-job aggregate in approximately 2.11 ms. The transaction was rolled back and left zero benchmark rows. These measurements do not replace production telemetry, but they do not justify adding cache invalidation complexity at the current scale.

If future measurements justify caching, cache keys must include company, window size, timezone, and analytics schema/version; TTL must be short and invalidation semantics documented before activation.
