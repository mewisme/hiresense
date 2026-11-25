# Claude-inspired Emerald redesign: progress ledger

## Routes

| Route group                                                                   | Files                                                                            | Status   | Notes                                                  |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | -------- | ------------------------------------------------------ |
| Root (layout, loading, error, not-found, login, verify-email, phone-input-qa) | features/auth, app/*                                                             | VERIFIED | /login 390 light                                       |
| Public `/`, `/jobs`, `/jobs/[jobId]`, `/companies`, `/companies/[companyId]`  | features/public                                                                  | VERIFIED | 1440/390/768 light+dark: /, /jobs, /companies          |
| Candidate (10 routes incl. resume preview)                                    | features/candidate, resume-profile, matching, interviews                         | VERIFIED | /candidate 1440, /applications 390, /resumes 1440 dark |
| Recruiter (13 routes)                                                         | features/recruiter                                                               | VERIFIED | /recruiter 1440, /applications 390 dark                |
| Admin (12 routes)                                                             | features/admin, notifications                                                    | VERIFIED | /admin/users 1440                                      |
| Shared components                                                             | components/{app-shell,public-site,page,reui,filter,location,extend}, packages/ui | DONE     | reviewed in source                                     |

## Shared tokens/components updated

globals.css tokens, layout.tsx fonts, button/card/badge, page-header, status-badge, page-empty-state, app-shell/public-site headers.

## Remaining tasks

See sweep results below.

## Validation results

- web typecheck, ui typecheck, i18n:check pass.
- web lint: 6 errors, all react-hooks/set-state-in-effect in logic (admin views, interview panels, applicants-list-view); not styling, pre-existing.
- Final greps: palette (only PDF canvas bg-white and a frame.tsx before-shadow), gradient, backdrop-blur, text-[10/11px], uppercase classes: clean.
- Browser (dev server): body bg #FAF9F5-equivalent, hero h1 Source Serif 4, Vietnamese diacritics render, no horizontal scroll at 390 after category-filter fix.

## Known limitations

- Not browser-verified: dialogs/drawers/toasts, loading/error states, job create validation, admin pages other than users, resume preview (reviewed in source only). `pnpm build` not run (web must be stopped first).
- Reference capture of claude.ai not performed; tokens derive from the brief.

# Redesign v2 (shadcn + ReUI standardization)

Spec: docs/design/redesign-v2-audit-and-plan.md.

| Area                                                                                                                                      | Status                                       | Notes                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Foundation (PageHeader serif prop, StatusBadge, PageEmptyState, MetricCard, RecordLayout, SettingsRail, AppDataGrid, route loading/error) | DONE                                         | typecheck, i18n:check OK                                                                                                                    |
| Admin (10 tables -> AppDataGrid, MetricCard, company detail Tabs)                                                                         | DONE                                         | rendered with mocked API (empty states) at 1440/390                                                                                         |
| Recruiter (home, companies, jobs, applicants, hub, analytics, job form Stepper, result RecordLayout)                                      | DONE                                         | Stepper/forms not exercised in browser                                                                                                      |
| Applicant kanban                                                                                                                          | VERIFIED (mocked)                            | APPLIED->HIRED drop sends no PATCH; APPLIED->SCREENING sends `{stageId}`                                                                    |
| Interview calendar (API + web)                                                                                                            | VERIFIED (API unit spec 32/32; web rendered) | e2e authz case not written; REVIEWER can read the company calendar like the existing list (docs line said excluded: code and docs disagree) |
| Candidate (home, applications, profile/settings SettingsRail, lists as Item rows, resume views, recommendations split)                    | DONE                                         | audience Playwright: 3 known failures remain (cases 3, 6, 8)                                                                                |
| Evidence component adopted                                                                                                                | DONE                                         | cv-job-insights spec passes (quotes behind disclosure)                                                                                      |
| Public + auth (jobs split, job detail Scrollspy, auth cards)                                                                              | DONE                                         | Scrollspy needs a real-browser check on a long job                                                                                          |

Smoke: 17 routes x (1440, 390) rendered with mocked APIs, no page errors, no horizontal overflow. Not verified against a real backend or database (Docker was not running); dark mode and live admin pagination (page 2) not checked.
