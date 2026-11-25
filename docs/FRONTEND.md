# Frontend (`apps/web`) & UI System (`packages/ui`)

## Stack & Build Configuration

- **Framework**: Next.js `16.4.1` (App Router, `reactCompiler: true`), React `19.2.8`, TypeScript 6, Tailwind CSS 4.
- **Libraries**: `next-intl` (`vi` default, `en`), `nuqs` (URL filter state), `next-themes`, `@tanstack/react-table`, `@tanstack/react-virtual`, `@dnd-kit/*`, `recharts@3.8.0`, `@embedpdf/*` (MIT-licensed Extend PDF viewer in `src/components/extend/`), `react-phone-number-input`, `lucide-react`.
- **Entry & Proxy (`apps/web/next.config.ts`)**:
  - There is **no `middleware.ts` or `proxy.ts`**.
  - Same-origin `/api/:path*` requests are rewritten via `beforeFiles` to `${WEB_API_INTERNAL_URL || 'http://localhost:4000'}/api/:path*` (requires `https:` on Vercel).
  - Leave `NEXT_PUBLIC_API_URL` empty for same-origin `/api/*`; never set it to `/api` (client paths already include `/api`).
  - `WEB_BUILD_STANDALONE=true` enables `output: 'standalone'` in Docker builds; host production (`pnpm start:web`) uses normal Next.js output via `apps/web/scripts/server.mjs` (`WEB_PORT ?? PORT ?? 3000`).
  - Server-side public discovery pages use `src/lib/public-api-server.ts` (ISR `revalidate = 60`).

## Route Map (`apps/web/src/app/`)

| Area      | Layout / Gate                                         | Routes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public    | `(public)/layout.tsx` (`PublicSiteShell`)             | `/`, `/jobs`, `/jobs/[jobId]`, `/companies`, `/companies/[companyId]`                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Auth      | Root layout                                           | `/login`, `/verify-email`                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Candidate | `candidate/layout.tsx` (`WorkspaceGate` + `AppShell`) | `/candidate`, `/candidate/profile`, `/candidate/resumes`, `/candidate/resumes/[resumeId]/versions/[versionId]/preview`, `/candidate/recommendations`, `/candidate/saved-jobs`, `/candidate/applications`, `/candidate/applications/[applicationId]`, `/candidate/notifications`, `/candidate/settings`                                                                                                                                                                                                |
| Recruiter | `recruiter/layout.tsx` (`WorkspaceGate` + `AppShell`) | `/recruiter`, `/recruiter/profile`, `/recruiter/applications`, `/recruiter/notifications`, `/recruiter/companies`, `/recruiter/companies/new`, `/recruiter/companies/[companyId]`, `/recruiter/companies/[companyId]/analytics`, `/recruiter/companies/[companyId]/jobs`, `/recruiter/companies/[companyId]/jobs/new`, `/recruiter/companies/[companyId]/jobs/[jobId]`, `/recruiter/companies/[companyId]/jobs/[jobId]/applications`, `/recruiter/companies/[companyId]/applications/[applicationId]` |
| Admin     | `admin/layout.tsx` (`WorkspaceGate` + `AppShell`)     | `/admin`, `/admin/users`, `/admin/recruiter-requests`, `/admin/companies`, `/admin/companies/[companyId]`, `/admin/jobs`, `/admin/applications`, `/admin/ai-runs`, `/admin/audit-events`, `/admin/skills`, `/admin/notifications`, `/admin/notifications/operations`                                                                                                                                                                                                                                  |
| Special   | Root                                                  | `manifest.ts` (PWA), `loading.tsx`, `error.tsx`, `not-found.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                                      |

## Client Auth, API Client & Realtime (`src/lib/`)

- **`api-client.ts`**: Cookie-based (`credentials: 'include'`), `useSyncExternalStore` session state, `ApiError`, and single-flight refresh coordinated across tabs via Web Locks (`navigator.locks.request('hiresense-refresh')`) with `409 AUTH_REFRESH_CONFLICT` recovery via `probeMe()`. Always reuse `apiRequest`, `apiUpload`, `apiBlob`, and `publicApiRequest`.
- **`WorkspaceGate` (`src/components/app-shell/workspace-gate.tsx`)**: Force-validates session identity on private pathname changes. Upstream/network failures render an unavailable state rather than clearing the session; only a final `401` logs the user out.
- **`src/lib/realtime/`**: Optional WebSocket invalidation transport (`ws-transport.ts`, `use-realtime-invalidation.ts`, 64 KB frame cap) connecting to `NEXT_PUBLIC_REALTIME_URL` when backend realtime is enabled, triggering REST refetches with slow polling fallback.

## UI Components & Filters

- **Shared Primitives (`packages/ui`)**: 60 shadcn components built on `@base-ui/react` (`base-nova` preset, no `@radix-ui/*`) + Tailwind v4 OKLCH emerald theme tokens (`src/styles/globals.css`). Import via `@hiresense/ui/components/*`.
- **App-Local ReUI (`apps/web/src/components/reui/`)**: Copy-and-own Base UI components including `table-filters.tsx` (unified scalar table filtering across admin/recruiter/candidate tables), `cascader/*` (industry/location/skill pickers), `data-grid/*` + `app-data-grid.tsx` (the one table for every management screen: Frame > FrameHeader(TableFilters) > FramePanel p-0 > AppDataGrid, server or client pagination, error/retry/empty built in), `kanban.tsx` (recruiter applicant board), `event-calendar/*` (read-only interview calendar; vendored, eslint-ignored), `scrollspy.tsx` (job detail table of contents), `icon-stack.tsx`, `filters/*`, `page-pagination.tsx` (1-based pagination, hides for ≤1 page), `category-filter.tsx` (pills for small enums ≤8 values, `''` for All), `phone-input.tsx` (Vietnam default, E.164 edits), `date-selector.tsx`, `stepper.tsx`, `timeline.tsx`, `autocomplete.tsx`, `badge.tsx`, `icon-tile.tsx`. `filter-chips.tsx` was removed: `TableFilters` is the only table filter mechanism.
- **URL Filter State (`src/hooks/use-filter-query-state.ts`)**: Thin `nuqs` wrapper. Keep incomplete filter drafts in local component state and push to URL only for complete rules.

## Internationalization (`src/i18n/`)

- Locales: `vi` (default) and `en`, stored in cookie `NEXT_LOCALE`, default timezone `UTC`.
- Message catalogs (`src/i18n/messages/{vi,en}.json`) maintain exact parity (**17 top-level namespaces, 2,062 leaf keys each**). Validate with `pnpm --filter @hiresense/web i18n:check` (`scripts/check-i18n.mjs`).
- `src/i18n/error-registry.ts` maps backend error messages, stage transitions, AI error codes, and HTTP statuses to localized user-safe strings; never echo raw exceptions.

## Score Presentation & Audience Boundary

- **`src/features/matching/score-presentation.ts`**: `groupMatchComponents()` maps persisted match components into **3 business groups** — `SKILL` (combining `SKILL`, `SKILL_EXACT`, `SKILL_SEMANTIC` via `sum(weightedScore) / sum(weight)` without intermediate rounding), `EXPERIENCE`, and `EDUCATION`.
- Handles v3 `NOT_APPLICABLE` and legacy v2 `NOT_REQUIRED` clearly; renders undetermined (`null`) scores as em-dash (`—`), never `0`.
- **`match-result-panel.tsx`** renders radial gauge + human-readable weight-renormalization notices and skill evidence filters. Non-admin views (`candidate`, `recruiter`) never display pipeline codes, model names, revisions, config hashes, or raw diagnostics (verified by `e2e/audience-boundary.spec.ts` and `e2e/score-presentation.spec.ts`).

## PWA & Web Push (`public/sw.js`, `src/lib/web-push-client.ts`)

- Service worker `/sw.js` (served `no-cache, no-store, must-revalidate`, `CSP: default-src 'self'`) stores the active user `bindingId` in IndexedDB (`hiresense-push`) to drop cross-account/expired pushes, validates same-origin `targetPath` on click, and clears `hiresense-*` notifications on logout (`CLEAR_BINDING`).

## Claude-inspired Emerald Design Language

Source of truth: `packages/ui/src/styles/globals.css` (OKLCH, mirrored in `.dark`, registered through `@theme inline`). Names follow shadcn; extra roles extend it, there is no second token system. `pnpm theme:contrast` (`scripts/check-theme-contrast.mjs`) parses the real tokens and fails on any text pair under 4.5:1 or UI pair under 3:1 in either theme.

**Strategy**: emerald is the action color; every other hue is named for a meaning.

| Role                | Hue                                   | Tokens                                                                           | Use                                                                             |
| ------------------- | ------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Surfaces            | 110 light / 165 dark, chroma <= 0.015 | `background card popover surface-2 muted secondary accent border input sidebar*` | green-leaning paper / forest ink; dark elevation by lightness (.20 / .24 / .26) |
| Action              | 165                                   | `primary primary-foreground primary-soft primary-soft-foreground ring`           | CTA, selection, focus; `--brand` non-text only                                  |
| Success             | 145                                   | `success success-foreground success-soft success-text`                           | done states; soft badge/text/check only, never a solid button                   |
| Info / insight      | 275 (iris)                            | `info* insight*`                                                                 | in-progress states, AI-derived evidence (quote rule + panel)                    |
| Warning / highlight | 70-85 (saffron)                       | `warning* highlight*`                                                            | needs attention, saved/featured; solid saffron is graphic only (1.9:1)          |
| Destructive         | 20                                    | `destructive destructive-foreground destructive-soft destructive-text`           | failure, reject, delete                                                         |
| Charts              |                                       | `chart-1..6` (emerald, iris, saffron, rose, slate-teal, grey)                    | categorical series, `chart-1` alone for single series                           |

Each semantic role is a quartet: solid, `-foreground` (text on solid), `-soft` (tinted surface), `-text` (readable on soft, background and card). Use `-soft` + `-text` for chips, alerts and inline status; do not build tints with `bg-*/10` opacity math. ReUI `Badge` `*-light`/`*-outline` variants (plus `insight-light`, `highlight-light`) already read these tokens.

- **Fonts**: Geist (sans, UI), Geist Mono, Source Serif 4 (`--font-source-serif`, subsets latin/latin-ext/vietnamese) as `--font-serif`/`--font-heading`. Serif ONLY for display moments via `text-display`: page titles, public hero and section headings, dialog/sheet/drawer/empty titles, job title on job detail, dashboard section headings. Tables, forms, nav, badges, card titles, stat numbers stay sans.
- **Shape/shadow/motion**: cards `rounded-xl` without shadow; inputs/buttons `rounded-lg`; status pills `rounded-full`; `shadow-soft` only on popovers, dialogs, toasts, the public search composer. Motion `duration-200 ease-[var(--ease-claude)]`, `transition-colors` for hover; `prefers-reduced-motion` disables transitions/animations globally.
- **Status colors** (`StatusBadge`): success (HIRED, OFFER, ACTIVE, PUBLISHED, VERIFIED, COMPLETED, READY, SUCCEEDED, MATCHED), info (SCHEDULED, SCREENING, SHORTLISTED, INTERVIEW, PROCESSING), warning (PENDING, PARTIAL, UNKNOWN), destructive (FAILED, REJECTED, MISSING, DISABLED), outline (APPLIED, DRAFT, CLOSED, CANCELLED, WITHDRAWN). Color is never the only signal: the label is always shown. No hardcoded palette classes (`amber-*`, `red-*`, `emerald-*`, `bg-white`, `bg-black`).
- **Evidence and saved**: CV quotes use `border-insight bg-insight-soft`; saved-job bookmark uses `fill-highlight text-highlight-text`; unread counters use `bg-primary` (white on `--brand` fails AA at 10px).
- **Do not**: gradients, glows, `backdrop-blur`, pure-white cards, uppercase micro-labels, text below 12px (except counters in ≤16px circles), a different palette for admin.

## Redesign v2: shadcn + ReUI composition

- **Panels**: `Card` for KPIs/bounded content, `Frame` for tables, lists and tools; never one inside the other. No hand-written `div rounded-* border` panels, no `space-y/x-*` (use `flex flex-col gap-*`), no `<Table>` outside `components/reui/data-grid`.
- **Shared page components** (`components/page`): `PageHeader` (`serif` prop: serif on candidate/public/auth only, recruiter/admin sans), `MetricCard`, `RecordLayout` (main + 320px aside), `SettingsRail` + `useSettingsSection` (URL key `section`), `StatusBadge` (status -> ReUI Badge `*-light` variant map, no dot), `PageEmptyState` (plain shadcn `Empty`, sans title), `RouteSkeleton`/`RouteError` used by `loading.tsx`/`error.tsx` in `app/{candidate,recruiter,admin}`.
- **Evidence** (`components/evidence/evidence-item.tsx`): the one signature element. Requirement, CV quotes with a left `--insight` rule (optionally behind a disclosure via `quotesLabel`), one-line verdict Badge. Used by match result, CV-job insights and recommendation reasons. Never shows percentages or fit levels to candidates.
- **Recruiter board** (`features/recruiter/applicants-board.tsx`, `?view=board`): drops are validated with `stage-transitions.ts` (mirror of the API table; the server stays authoritative), optimistic update with rollback, REJECTED needs a reason of at least 10 characters.
- **Interview calendar**: `/candidate/interviews` and `/recruiter/companies/[companyId]/interviews` read `GET /api/candidates/me/interviews` and `GET /api/companies/:companyId/interviews` (`from`, `to`, 1-62 days, max 500).
