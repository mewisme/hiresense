# Transactional Emails

Branded React Email system for the two email paths HireSense actually sends. It changes how emails look and are rendered; the Resend transport, recipient authorization, queueing, retries and idempotency are unchanged.

## What is sent

| Path                                                                   | Template                                       | Recipient                        |
| ---------------------------------------------------------------------- | ---------------------------------------------- | -------------------------------- |
| `AuthService.sendVerificationEmail`                                    | `verification-email.tsx`                       | User registering / resending     |
| `AuthService.sendPasswordResetEmail`                                   | `password-reset-email.tsx`                     | Active user who forgot password  |
| `NotificationDeliveryService.processDelivery` (`EMAIL` channel branch) | `application-email.tsx`, `interview-email.tsx` | Candidate                        |
|                                                                        | `processing-failed-email.tsx`                  | Admin (`PROCESSING_FAILED` only) |

Eligibility is owned by `NotificationDeliveryService.isEligibleForEmail` and is not part of this system: candidate application submitted/withdrawn, stage changes only `OFFER`/`HIRED`/`REJECTED`, interview scheduled/rescheduled/cancelled, and admin processing failures. There is no invitation, digest or marketing email.

Locale is the recipient's `notificationLocale` (`vi` default, `en`). The renderer rejects any other event or stage with `EMAIL_TEMPLATE_INPUT_INVALID` instead of falling back to a generic template.

## Layout

All code is in `apps/api/src/infrastructure/email/` (API-only; there is no separate package).

```
theme/email-tokens.generated.ts   GENERATED hex/px tokens (light + dark, spacing, radius)
theme/email-theme.ts              typography, layout, paint() and dark-mode CSS
components/                       EmailLayout, Heading, Text, Link, Button, Badge, Card, InfoBlock
templates/                        verification, password-reset, application, interview, processing-failed
email-copy.ts                     vi/en strings, stage labels, subjects
email-contracts.ts                Zod input schemas, URL rules, EmailTemplateError
email-renderer.tsx                renderVerificationEmail / renderNotificationEmail
dev/                              fixtures, render script, preview factory (not in production build)
previews/{vi,en}/                 React Email preview entries (not in production build)
```

Components wrap official `react-email` primitives (`Html`, `Section`, `Row`, `Column`, `Button`, ...) and never import web/shadcn/ReUI components. They use only table layout, inline styles, hex colours and px sizes.

## Theme

Colours come from the website: `packages/ui/src/styles/globals.css` (`:root`, `.dark`). `scripts/generate-email-theme.mjs` resolves OKLCH and aliases to sRGB hex and writes `email-tokens.generated.ts`.

```
pnpm emails:theme          regenerate after any change to the web tokens
pnpm emails:theme:check    fail when the committed file is stale (also covered by test:env)
```

Unsupported formats (anything but OKLCH without alpha, hex, `var()` aliases) fail by token name rather than guessing. `scripts/email-theme.test.mjs` also asserts WCAG AA (4.5:1) for the text/background pairs the components use, in both modes. Never edit the generated file or define colours in components; use `paint({ bg, fg, border })` so each colour gets an inline light value and a class the dark stylesheet overrides.

Dark mode is progressive enhancement (`prefers-color-scheme` plus Outlook.com `[data-ogsc]`). Email is fully readable with all `<style>` removed. Display headings use a Times-first serif stack because Georgia lacks some stacked Vietnamese glyphs; Geist/Source Serif 4 are only used where the client already has them.

## Components

| Component        | Props of note                                                                                                         |
| ---------------- | --------------------------------------------------------------------------------------------------------------------- |
| `EmailLayout`    | `locale`, `title`, `preview`, `homeUrl`, `audience` (`candidate`/`admin`/`verification`/`account`), `preferencesUrl?` |
| `EmailHeading`   | `variant`: `display` (serif h1), `title` (sans h1), `section` (h2); one h1 per email                                  |
| `EmailText`      | `variant`: `body`, `muted`, `small`                                                                                   |
| `EmailLink`      | `href` required                                                                                                       |
| `EmailButton`    | `href` required, `variant`: `default`/`outline`, `flush` removes bottom margin                                        |
| `EmailBadge`     | `tone`: `neutral`/`info`/`success`/`warning`/`destructive`                                                            |
| `EmailCard`      | neutral bordered surface for grouped facts                                                                            |
| `EmailInfoBlock` | `tone`, `title?`; newlines in string children become `<br />`                                                         |

Classic Outlook gets a 600px ghost table: `EmailLayout` emits two static marker spans and the renderer swaps them for balanced `<!--[if mso]>` comments after rendering.

## Rendering contract

```ts
renderVerificationEmail({ locale, baseUrl, verificationUrl, expiresInHours }): Promise<RenderedEmail>
renderPasswordResetEmail({ locale, baseUrl, resetUrl, expiresInMinutes }): Promise<RenderedEmail>
renderNotificationEmail({ locale, type, jobTitle?, companyName?, stageCode?, rejectionReason?,
                          errorCode?, interview?, targetPath, baseUrl }): Promise<RenderedEmail>
// RenderedEmail = { subject, html, text }
```

- The tree is rendered once with `render`; plain text is derived from the same HTML with `toPlainText` (headings keep their case).
- `baseUrl` must be HTTPS (HTTP only for `localhost`, `127.0.0.1`, `[::1]`) with no credentials. `targetPath` must start with a single `/` and stay on the base origin. `verificationUrl` and `resetUrl` must share the base origin. Dynamic data is escaped by React; subjects are collapsed to one line.
- Blank optional text is treated as absent: no empty feedback block, no `null`/`undefined` output. Interview times are formatted in the interview's own `timezone`; an invalid zone or `endsAt <= startsAt` is rejected.
- Failures throw `EmailTemplateError` with only `EMAIL_TEMPLATE_INPUT_INVALID` or `EMAIL_TEMPLATE_RENDER_FAILED` and `retryable: false`, so a delivery fails permanently without a provider call and without leaking input or tokens.
- Callers use `email.publicWebUrl` (`BACKEND_EMAIL_WEB_PUBLIC_URL`) via `getOrThrow`; there is no hard-coded domain fallback.

`@react-email/render` loads `react-dom/server` through a native dynamic `import()`, so API Jest scripts run with `node --experimental-vm-modules`. Production Node needs nothing extra.

## Adding or changing an email

1. Add copy for both locales in `email-copy.ts` (types enforce parity).
2. Build the template from kit components; keep one h1 and a descriptive CTA.
3. Extend `email-contracts.ts` only if new input is needed, and wire the renderer.
4. Add fixtures in `dev/email-fixtures.ts` and one `previews/{vi,en}/<name>.tsx` per fixture (`export default previewOf('<id>')`).
5. Add renderer tests for the consumer-visible behavior, then run the commands below.

## Preview and QA

```
pnpm emails:dev                              React Email preview at http://localhost:4500
pnpm emails:render [--list] [--template id]  final HTML/text to .local/qa/emails (+ manifest.json)
pnpm emails:qa                               render, then Chromium checks
```

`emails:qa` opens every rendered artifact at 390px and 1440px (320px for edge fixtures) in light and dark, and again at 390px with style blocks removed. It checks horizontal overflow, one `h1`, `lang`, absolute links, link text, no images, CTA clipping and text contrast. Screenshots for key fixtures land in `.local/qa/emails/screenshots`. First run needs `pnpm --filter @hiresense/api exec playwright install chromium`.

None of these commands sends mail or needs a database, Valkey or provider credentials. Do not use the preview's Send button or `email resend setup`. Restart nothing: during `nest start --watch`, edited TSX reloads like any API code.

## Client compatibility

Verified in this repository: Chromium rendering (light/dark, mobile/desktop, styles removed), production CommonJS rendering from a `pnpm deploy --prod` package without `@react-email/ui`, and structural HTML checks (table layout, inline styles, balanced MSO comments, no CSS variables/OKLCH/rem/flex/grid, HTML < 80 KiB).

**Not verified**: Gmail web/mobile (including forced dark-mode inversion), classic Outlook's Word engine, Apple Mail/iOS. These need an authorized inbox or testing service; the design uses the usual fallbacks (ghost table, cell-level button background, inline colours) but they are untested. Sender-domain SPF/DKIM/DMARC is infrastructure outside this repository; check it with the Resend domain settings before production use.
