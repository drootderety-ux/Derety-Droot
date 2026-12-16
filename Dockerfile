# Multi-stage build (owner review item 6): pnpm build → slim runtime.
# PDF export needs a full Chromium at RUNTIME — the runtime stage installs it,
# which is also why serverless targets (Vercel etc.) are not supported
# (README "Deployment").

FROM node:20-alpine AS base
RUN corepack enable && corepack prepare pnpm@9 --activate

FROM base AS deps
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
COPY prisma ./prisma
# Browsers come from the system chromium package in the runtime stage, not
# from Playwright's downloader.
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN pnpm install --frozen-lockfile

FROM base AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# The build needs a DATABASE_URL even though no DB is contacted at compile time.
ENV DATABASE_URL="file:./build-placeholder.db"
RUN pnpm db:generate && pnpm build

FROM base AS runtime
WORKDIR /app
ENV NODE_ENV=production

# PDF rendering: full Chromium + its system dependencies.
RUN apk add --no-cache chromium nss freetype harfbuzz ca-certificates ttf-freefont \
    && mkdir -p /home/node/.cache/ms-playwright \
    && chown -R node:node /home/node
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=0 \
    PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium-browser

COPY --from=build /app/package.json ./package.json
COPY --from=build /app/pnpm-lock.yaml ./pnpm-lock.yaml
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/next.config.mjs ./next.config.mjs

# Uploaded logos are written here; keep it on a volume in production.
RUN mkdir -p /app/public/uploads && chown -R node:node /app/public/uploads
VOLUME ["/app/public/uploads"]

USER node
EXPOSE 3000

# Migrations run first; the app serves after they succeed.
CMD ["sh", "-c", "npx prisma migrate deploy && npm run start"]
