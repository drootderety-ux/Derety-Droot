# QuickQuote

Quote & estimate generator SaaS for small businesses and contractors (US market).
MVP complete — all seven build stages are merged.

## Stack

- Next.js 14 (App Router) + TypeScript (strict) + Tailwind CSS + shadcn/ui + lucide-react
- Prisma + SQLite (dev database; production target is PostgreSQL)
- Auth.js (NextAuth v5) with email + password credentials
- Vitest for unit tests
- pnpm as the package manager

## Run

```bash
pnpm i
pnpm db:migrate   # apply Prisma migrations (creates prisma/dev.db)
pnpm db:seed      # optional: demo data (idempotent — safe to run repeatedly)
pnpm dev          # http://localhost:3000
```

### Seed accounts

| Account | Password | Role |
|---|---|---|
| `admin@quickquote.test` | `Admin12345!` | Administrator (`isAdmin`) |
| `demo@quickquote.test` | `Demo12345!` | Demo user with company profile, 5 clients, 10 catalog items, 4 quotes (DRAFT/SENT/APPROVED/REJECTED), and the `WELCOME10` promo code (10% off) |

## Environment

Copy `.env.example` to `.env`. Every variable is commented there; the short version:

- `DATABASE_URL` — SQLite file URL for dev (`file:./dev.db`); a PostgreSQL URL in production.
- `AUTH_SECRET` — Auth.js secret; generate with `openssl rand -base64 32`.
- `PAYPAL_CLIENT_ID` / `PAYPAL_CLIENT_SECRET` / `PAYPAL_WEBHOOK_ID` / `PAYPAL_ENV` / `PAYPAL_API_BASE` — PayPal one-time payment credentials. Without them the billing routes answer `503 BILLING_NOT_CONFIGURED` and the UI shows a friendly message.
- `PAYPAL_MOCK` — set to `1` to enable the mock capture endpoint for dev/tests/smoke. **Never enable in production.**
- `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` — outgoing email. Without `SMTP_HOST` the dev fallback prints every letter to the console with a `[DEV EMAIL]` marker; in production the registration route answers `503 EMAIL_NOT_CONFIGURED` (verification email is mandatory). Port 465 = implicit TLS, 587 = STARTTLS.
- `TRUSTED_PROXY_COUNT` — how many reverse proxies in front of the app append the real client IP to `X-Forwarded-For`. Default `0`: the header is **never trusted** (it is client-writable) and the socket address is used instead. Behind nginx/Caddy/Traefik set `1`.

## Checks

```bash
pnpm lint        # ESLint (next/core-web-vitals + prettier)
pnpm typecheck   # tsc --noEmit, strict
pnpm test        # Vitest
pnpm build       # production build
pnpm db:migrate  # apply Prisma migrations
```

## Architecture notes

- **`calculateQuote` is the single source of truth for all money math.** The editor's live
  preview, the server-side persistence check, the public page, and the PDF renderer all
  consume its output; no component recomputes totals. Amounts are stored in **minor units**
  (cents) with half-up rounding; discounts, tax modes, and per-rate breakdowns are covered
  by unit tests.
- **Payment idempotency.** PayPal captures are keyed by order id — a repeated capture or a
  webhook replaying the same order returns the original payment instead of creating a
  second one. Client decisions (approve/reject) are one-time per document; a repeated
  decision returns the recorded outcome.
- **Captured amounts are verified** (`src/lib/billing/purchase-pricing.ts`,
  `checkCapturedAmount`): the PayPal capture amount and currency must equal the expected
  price (plan price minus promo). A mismatch records a `MISMATCH` payment + a
  `PAYMENT_AMOUNT_MISMATCH` audit entry and **never grants Pro**.
- **Refunds cut the paid period.** At capture time the payment stores
  `meta.previousProUntil`; on a refund (webhook, idempotent by `providerEventId`)
  `proUntil` is restored to that value — a refund of the first purchase drops the account
  to Free, a refund of a later purchase returns the user to the previous purchase's
  remaining period.
- **Locale.** The UI defaults to en-US with a full ru dictionary (`src/lib/i18n/`); each user
  picks their locale in `/settings/account`, and documents carry their own `documentLocale`
  so a Russian document renders in Russian regardless of the viewer's UI language.
- **Plan limits** live only in `src/config/pricing.ts`. Pro plans are one-time purchases —
  periods stack, nothing auto-renews. The Free quote limit is enforced atomically
  (conditional `updateMany`): parallel creations can never exceed the quota.
- **Emails** are sent via SMTP (`src/lib/email/`, nodemailer) with en/ru HTML templates
  (inline CSS, no external images). Without `SMTP_HOST` the dev fallback logs each letter
  with a `[DEV EMAIL]` marker. Registration verification, password reset, and owner
  notifications on client decisions (approve/reject) are delivered; owner notifications
  apply to Pro plans only (the `viewNotifications` entitlement).
- **Rate limiting is persistent** (`src/lib/rate-limit.ts`, `RateLimitBucket` table):
  fixed-window counters in the database, atomic conditional updates, working on SQLite
  and PostgreSQL. Applied to login (5/min per IP+email), register (5/hour per IP),
  forgot-password (3/hour per IP+email), the public quote page (30/min per IP+token),
  and PDF export (10/hour per user). Exceeding a limit answers `429` with `Retry-After`.
- **PDF rendering is guarded by a semaphore** (`src/lib/pdf-semaphore.ts`): at most 2
  concurrent Chromium renders, queue timeout 30 s, then `503 PDF_BUSY`.
- **View counting filters bots**: user agents containing bot/crawler/link-preview markers
  (facebookexternalhit, Slack, Discord, Telegram, WhatsApp, etc.) never increment
  `viewCount` and write no `VIEWED` event.
- **Expiry reminders are in-app only** (dashboard badges and summary banner). External
  cron/email reminders need a scheduler and are deferred post-MVP.

## Security headers

Every response carries (next.config.mjs):

| Header | Value |
|---|---|
| `Content-Security-Policy` | see below |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` |
| `X-Frame-Options` | `DENY` (plus `frame-ancestors 'none'` in CSP) |

CSP: `default-src 'self'`, `script-src 'self' 'unsafe-inline'`, `style-src 'self'
'unsafe-inline'`, `img-src 'self' data: blob:`, `frame-src`/`connect-src` limited to
`self` + PayPal, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`.

**Known compromise:** `script-src` keeps `'unsafe-inline'` because Next.js App Router
injects inline bootstrap scripts into every page; dropping it would require middleware
that rewrites every document response with nonces. The remaining policy still blocks
remote script origins and all plugin/object content. Documented here and in
next.config.mjs.

## Cookie behavior

The public view cookie (`qq_viewed_<id>`) is `HttpOnly; Secure; SameSite=Lax`. `Secure`
is always on: modern browsers exempt `localhost` from the secure-cookie rule, so local
dev over plain http still receives it — verified in Chrome/Firefox. Over plain http on a
non-localhost host the cookie would be dropped, which is correct: production runs
behind TLS.

## Deployment

The recommended production path is a **VPS + Docker Compose** (app + PostgreSQL 16):
see `Dockerfile` and `docker-compose.yml` at the repo root.

```bash
cp .env.example .env        # fill POSTGRES_PASSWORD, AUTH_SECRET, SMTP_*, PayPal
docker compose up -d db
docker compose run --rm app npx prisma migrate deploy
docker compose up -d        # app on :3000
```

Put a TLS-terminating reverse proxy (Caddy, Traefik, nginx) in front of the app and set
`TRUSTED_PROXY_COUNT=1`. Uploaded logos live on the `uploads` Docker volume.

### Why not Vercel/serverless

PDF export launches a **full Chromium browser** (Playwright). Serverless platforms do
not keep a persistent filesystem with a complete Chromium and its font/CA dependencies,
and a cold browser launch per request exceeds the function limits. The Docker image
installs Chromium in the runtime stage; on a VPS this is a non-issue.

### Switching to PostgreSQL

The shipped schema/migrations target SQLite (the dev default). To run on PostgreSQL:

1. In `prisma/schema.prisma` change `provider = "sqlite"` to `provider = "postgresql"`.
2. Point `DATABASE_URL` at the Postgres URL (docker-compose sets this automatically):
   `postgresql://user:password@host:5432/quickquote`.
3. **Regenerate the migrations** — SQL dialects differ and SQLite migrations do not run
   on Postgres:
   ```bash
   rm -rf prisma/migrations            # or archive the old folder
   npx prisma migrate dev --name init  # against the empty Postgres database
   ```
4. Seed if wanted: `pnpm db:seed`.
5. Run `pnpm test` — the application code is provider-agnostic: enum-like columns are
   strings, amounts are integers, and no raw SQL in the codebase uses SQLite-specific
   syntax (the only `$queryRaw` is `SELECT 1` in the health probe).

### Deploy checklist

- Strong `AUTH_SECRET` (`openssl rand -base64 32`).
- `PAYPAL_MOCK` unset/empty, real PayPal credentials, `PAYPAL_ENV=live`.
- SMTP configured (`SMTP_HOST`, …) — otherwise registration cannot complete (503).
- `TRUSTED_PROXY_COUNT` matching the proxy in front of the app.

## Deployment notes

- **Dev** runs on SQLite (`file:./dev.db`) — zero setup, no server. Production deploys via
  Docker Compose (see "Deployment" above).
- SQLite does not support Prisma enums or `Decimal`, so enum-like columns are strings with
  documented allowed values (`prisma/schema.prisma`); moving to PostgreSQL can tighten these
  into real enums without application-code changes.
- Set a strong `AUTH_SECRET`, disable `PAYPAL_MOCK`, and supply real PayPal credentials
  (`PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID`, `PAYPAL_ENV=live`).
- The rate limiter is already persistent (database-backed), so multi-instance deployments
  behind one database share the same counters.

## Route map (all functional)

| Route | Purpose |
|---|---|
| `/` | Landing: offer, static document preview, Sign up / Pricing / Login |
| `/signup`, `/login`, `/forgot-password`, `/reset-password` | Auth flows (verification/reset links delivered via SMTP; `[DEV EMAIL]` console fallback without config) |
| `/onboarding` | First-run company profile setup |
| `/dashboard` | Document list, month summary, expiry reminders |
| `/quotes/new`, `/quotes/[id]/edit` | Document constructor with live preview |
| `/quotes/[id]` | Document card, timeline, share, PDF |
| `/clients`, `/catalog` | Client and price-list directories |
| `/settings/company` | Full company profile: logo, brand color, requisites, banking, document defaults |
| `/settings/account` | Locale, password change, sign out |
| `/settings/billing`, `/pricing`, `/checkout` | Plan info, payment history, PayPal checkout |
| `/admin` | Users, payments, promo codes, audit log |
| `/q/[token]` | Public document view with one-time approve/reject |
| `/api/health` | Health probe |
