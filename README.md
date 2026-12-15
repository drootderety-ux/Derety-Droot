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
- **Locale.** The UI defaults to en-US with a full ru dictionary (`src/lib/i18n/`); each user
  picks their locale in `/settings/account`, and documents carry their own `documentLocale`
  so a Russian document renders in Russian regardless of the viewer's UI language.
- **Plan limits** live only in `src/config/pricing.ts`. Pro plans are one-time purchases —
  periods stack, nothing auto-renews.
- **Emails are stubbed**: password reset and email verification log the one-time link to the
  server console (`console.log`). SMTP is intentionally not configured in the MVP.
- **Expiry reminders are in-app only** (dashboard badges and summary banner). External
  cron/email reminders need a scheduler and are deferred post-MVP.

## Deployment notes

- **Dev** runs on SQLite (`file:./dev.db`) — zero setup, no server.
- **Production** targets PostgreSQL: point `DATABASE_URL` at a Postgres connection string and
  run `pnpm db:migrate`. SQLite does not support Prisma enums or `Decimal`, so enum-like
  columns are strings with documented allowed values (`prisma/schema.prisma`); moving to
  PostgreSQL can tighten these into real enums without application-code changes.
- Set a strong `AUTH_SECRET`, disable `PAYPAL_MOCK`, and supply real PayPal credentials
  (`PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID`, `PAYPAL_ENV=live`).
- The in-memory auth rate limiter suits a single instance; use a shared store when scaling out.

## Route map (all functional)

| Route | Purpose |
|---|---|
| `/` | Landing: offer, static document preview, Sign up / Pricing / Login |
| `/signup`, `/login`, `/forgot-password`, `/reset-password` | Auth flows (reset links logged to console) |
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
