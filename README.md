# QuickQuote

Quote & estimate generator SaaS for small businesses and contractors (US market).
MVP complete — the code is finished; the tail of the build stages lands as a
draft PR chain (#15 → #16 → #17 → #18 → #19) awaiting owner review and merge.

## Stack

- Next.js 14 (App Router) + TypeScript (strict) + Tailwind CSS + shadcn/ui + lucide-react
- Prisma + PostgreSQL 16 (the only database — dev and production, run via Docker Compose)
- Auth.js (NextAuth v5) with email + password credentials
- Vitest for unit tests
- pnpm as the package manager

## Run

PostgreSQL is required; docker-compose.yml starts a dev instance:

```bash
cp .env.example .env      # set POSTGRES_PASSWORD and AUTH_SECRET
docker compose up -d db
pnpm i
pnpm db:migrate           # apply Prisma migrations
pnpm db:seed              # optional: demo data (idempotent — safe to run repeatedly)
pnpm dev                  # http://localhost:3000
```

Note: the database switched from SQLite to PostgreSQL (PR #10); existing SQLite
data is not carried over — migrations are recreated from scratch for the
PostgreSQL dialect.

### Seed accounts

| Account | Password | Role |
|---|---|---|
| `admin@quickquote.test` | `Admin12345!` | Administrator (`isAdmin`) |
| `demo@quickquote.test` | `Demo12345!` | Demo user with company profile, 5 clients, 10 catalog items, 4 quotes (DRAFT/SENT/APPROVED/REJECTED), and the `WELCOME10` promo code (10% off) |

## Environment

Copy `.env.example` to `.env`. Every variable is commented there; the short version:

- `DATABASE_URL` — PostgreSQL URL (`postgresql://quickquote:<password>@localhost:5432/quickquote` in dev with the compose `db` service).
- `AUTH_SECRET` — Auth.js secret; generate with `openssl rand -base64 32`.
- `APP_URL` — the public site origin used for **all** public absolute links: public share links and email links. **Required in production** — the app refuses to start without it, and in production the request `Host` header is never trusted (a forged `Host` behind a misconfigured proxy would otherwise point email links at an attacker's origin). Set it to the same address Caddy serves (see `SITE_ADDRESS`); dev may leave it unset (header fallback for local runs). PDF export does NOT use it since stage 16: Chromium renders over the internal address (see `PDF_RENDER_BASE_URL`).
- `PDF_RENDER_BASE_URL` — where the PDF renderer (Chromium, same container as the app) fetches the print page from. Defaults to `http://localhost:3000`; override only for unusual setups (e.g. a separate renderer container). The container fetching its own public `APP_URL` over DNS/TLS is exactly what breaks PDF export on servers.
- `SITE_ADDRESS` — public address for the Caddy service (empty = plain HTTP `:80` for local runs; a domain like `quotes.example.com` enables automatic HTTPS).
- `PAYPAL_CLIENT_ID` / `PAYPAL_CLIENT_SECRET` / `PAYPAL_WEBHOOK_ID` / `PAYPAL_ENV` / `PAYPAL_API_BASE` — PayPal one-time payment credentials. Without them the billing routes answer `503 BILLING_NOT_CONFIGURED` and the UI shows a friendly message.
- `PAYPAL_MOCK` — set to `1` to enable the mock capture endpoint for dev/tests/smoke. **Never enable in production.**
- `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` — outgoing email. Without `SMTP_HOST` the dev fallback prints every letter to the console with a `[DEV EMAIL]` marker; in production the routes that **must** deliver email (registration verification, password reset) answer `503 EMAIL_NOT_CONFIGURED`. Port 465 = implicit TLS, 587 = STARTTLS.
- `TRUSTED_PROXY_COUNT` — how many reverse proxies in front of the app append the real client IP to `X-Forwarded-For`. The compose stack ships Caddy as the one trusted proxy, so it defaults to `1`. Set `0` only if you detach Caddy and expose the app port directly (the header is then **never trusted** — it is client-writable — and rate-limit keys degrade to one shared bucket).

## Checks

The two DB-backed suites (payment grant idempotency, hardening concurrency)
run against a real PostgreSQL — CI provides one as a service container;
locally use the compose `db` (the `quickquote_test` database is created by
hand once):

```bash
docker compose up -d db
docker compose exec db psql -U quickquote -c "CREATE DATABASE quickquote_test"  # once
TEST_DATABASE_URL=postgresql://quickquote:<password>@localhost:5432/quickquote_test pnpm test
```

```bash
pnpm lint        # ESLint (next/core-web-vitals + prettier)
pnpm typecheck   # tsc --noEmit, strict
pnpm test        # Vitest (unit suites; DB-backed suites need TEST_DATABASE_URL)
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
  notifications on client decisions (approve/reject) are delivered; decision notifications
  go to **every plan** — the delivery loop is the product, not an upsell.
- **Rate limiting is persistent** (`src/lib/rate-limit.ts`, `RateLimitBucket` table):
  fixed-window counters in the database, atomic conditional updates. Applied to login
  (5/min per IP+email), register (5/hour per IP), forgot-password (3/hour per IP+email),
  the public quote page (30/min per IP+token), public approve/reject (10/min per
  IP+token — its own budget, separate from the page view), and PDF export (10/hour per
  user). Exceeding a limit answers `429` with `Retry-After`.
- **PDF rendering is guarded by a semaphore** (`src/lib/pdf-semaphore.ts`): at most 2
  concurrent Chromium renders, queue timeout 30 s, then `503 PDF_BUSY`. In Docker the
  route launches the system Chromium (`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`, set in the
  Dockerfile) — Playwright's own downloaded browser is not shipped in the image.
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

CSP: `default-src 'self'`, `script-src 'self' 'unsafe-inline'`,
`script-src-elem 'self' 'unsafe-inline' + PayPal origins`, `style-src 'self`
'unsafe-inline'`, `img-src 'self' data: blob:`, `frame-src`/`connect-src` limited to
`self` + PayPal, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`.

**Known compromise:** `script-src` (and `script-src-elem`) keep `'unsafe-inline'`
because Next.js App Router injects inline bootstrap scripts into every page; dropping
it would require middleware that rewrites every document response with nonces. Note
that `script-src-elem` needs `'unsafe-inline'` too — when the directive is present it
*overrides* `script-src` for `<script>` elements, and without it the inline bootstrap
scripts are blocked and pages break with CSP console errors (fixed in PR #10). The
remaining policy still blocks remote script origins and all plugin/object content.
Documented here and in next.config.mjs.

## Cookie behavior

The public view cookie (`qq_viewed_<id>`) is `HttpOnly; Secure; SameSite=Lax`. `Secure`
is always on: modern browsers exempt `localhost` from the secure-cookie rule, so local
dev over plain http still receives it — verified in Chrome/Firefox. Over plain http on a
non-localhost host the cookie would be dropped, which is correct: production runs
behind TLS.

## Deployment

The shipped production shape is **VPS + Docker Compose**: Caddy (TLS-terminating
reverse proxy, automatic HTTPS) → app → PostgreSQL 16. See `Caddyfile`,
`Dockerfile`, and `docker-compose.yml` at the repo root.

```bash
cp .env.example .env        # fill POSTGRES_PASSWORD, AUTH_SECRET, APP_URL, SITE_ADDRESS, SMTP_*, PayPal
docker compose up -d        # migrations run before the app starts; Caddy serves :80/:443
```

Local (no domain): the stack answers on http://localhost (plain HTTP). Production:
set `SITE_ADDRESS=quotes.example.com` and Caddy obtains certificates automatically.
Also set `APP_URL=https://quotes.example.com` — **mandatory in production**: the
app fails fast at startup (and on every request) if it is missing, because links
must never be built from request headers. PDF export is independent of it: the
render browser opens the page internally at `http://localhost:3000` (override
with `PDF_RENDER_BASE_URL`), which works identically locally and on the server.
Uploaded logos live on the `uploads` Docker volume. Only Caddy is exposed to the
internet; `TRUSTED_PROXY_COUNT` defaults to `1` for the Caddy hop, so rate-limit keys
use the real client IP.

### Why not Vercel/serverless

PDF export launches a **full Chromium browser** (Playwright). Serverless platforms do
not keep a persistent filesystem with a complete Chromium and its font/CA dependencies,
and a cold browser launch per request exceeds the function limits. The Docker image
installs Chromium in the runtime stage; on a VPS this is a non-issue.

### Deploy checklist

- Strong `AUTH_SECRET` (`openssl rand -base64 32`).
- `APP_URL` set to the public origin (e.g. `https://quotes.example.com`, matching `SITE_ADDRESS`) — **required**, the app refuses to start without it.
- `PAYPAL_MOCK` unset/empty, real PayPal credentials, `PAYPAL_ENV=live`.
- SMTP configured (`SMTP_HOST`, …) — otherwise registration and password reset cannot complete (503).
- `SITE_ADDRESS` set to the public domain (automatic HTTPS), or unset for plain HTTP.
- `TRUSTED_PROXY_COUNT=1` (the compose default) matching the Caddy hop.
- The rate limiter is persistent (database-backed), so multi-instance deployments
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
