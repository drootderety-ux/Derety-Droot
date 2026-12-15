# QuickQuote

Quote & estimate generator SaaS for small businesses and contractors (US market).

## Stack

- Next.js 14 (App Router) + TypeScript (strict) + Tailwind CSS + shadcn/ui + lucide-react
- Prisma + SQLite (dev database; production target is PostgreSQL)
- Auth.js (NextAuth v5) with email + password credentials
- Vitest for unit tests
- pnpm as the package manager

## Run

```bash
pnpm i && pnpm db:migrate && pnpm dev
```

The first run creates the SQLite database (`prisma/dev.db`), applies migrations, and
starts the dev server on http://localhost:3000.

Seed the demo data (idempotent — safe to run repeatedly):

```bash
pnpm db:seed
```

### Seed accounts

| Account | Password | Role |
|---|---|---|
| `admin@quickquote.test` | `Admin12345!` | Administrator (`isAdmin`) |
| `demo@quickquote.test` | `Demo12345!` | Demo user with company profile, 5 clients, 10 catalog items, 4 quotes (DRAFT/SENT/APPROVED/REJECTED), and the `WELCOME10` promo code (10% off) |

## Environment

Copy `.env.example` to `.env` and adjust:

- `DATABASE_URL` — SQLite file URL (`file:./dev.db`)
- `AUTH_SECRET` — Auth.js secret (`openssl rand -base64 32`)
- `BILLING_MODE` — `mock` | `manual` | `paypal` (billing itself lands in Stage 6)
- `PAYPAL_ENV`, `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID` — PayPal Orders API v2 credentials

## Checks

```bash
pnpm lint        # ESLint (next/core-web-vitals + prettier)
pnpm typecheck   # tsc --noEmit, strict
pnpm test        # Vitest
pnpm db:migrate  # apply Prisma migrations
```

## Schema notes

- All monetary amounts are stored in **minor units** (cents); rates and quantities are floats.
- SQLite (Prisma) does not support enums or `Decimal`, so enum-like columns are strings with
  documented allowed values (see `prisma/schema.prisma`). Moving to PostgreSQL can tighten
  these into real enums without changing the application code.
- Plan prices, periods, and limits live only in `src/config/pricing.ts`.
- Auth rate limiting (5 failed logins per minute per IP+email) is in-memory for the
  single-instance dev deployment.

## Route map

| Route | Status |
|---|---|
| `/` | Landing (Stage 1) |
| `/signup`, `/login`, `/forgot-password`, `/reset-password` | Functional (Stage 1; real emails in Stage 6) |
| `/onboarding` | Stub — Stage 2 |
| `/dashboard` | Stub — Stage 5 |
| `/quotes/new` | Stub — Stage 3 |
| `/clients`, `/catalog` | Stub — Stage 2 |
| `/settings/company` | Stub — Stage 2 |
| `/settings/account` | Stub — Stage 7 |
| `/settings/billing`, `/pricing` | `/pricing` shows real plan data (Stage 1); billing — Stage 6 |
| `/admin` | Stub — Stage 6 |
| `/q/[token]` | Stub — Stage 4 |
| `/api/health` | Functional (Stage 1) |
