FROM node:24-slim AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@12.23.0 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json ./apps/api/
COPY packages/domain/package.json ./packages/domain/
COPY packages/db/package.json ./packages/db/
COPY packages/auth/package.json ./packages/auth/
COPY packages/contract/package.json ./packages/contract/
RUN pnpm install --frozen-lockfile --filter @gestion-comercial/api...

FROM base AS prod-deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json ./apps/api/
COPY packages/domain/package.json ./packages/domain/
COPY packages/db/package.json ./packages/db/
COPY packages/auth/package.json ./packages/auth/
COPY packages/contract/package.json ./packages/contract/
RUN pnpm install --prod --frozen-lockfile --filter @gestion-comercial/api...

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=deps /app/packages ./packages
COPY tsconfig.base.json package.json pnpm-workspace.yaml ./
COPY packages/domain ./packages/domain
COPY packages/db ./packages/db
COPY packages/auth ./packages/auth
COPY packages/contract ./packages/contract
COPY apps/api ./apps/api
RUN pnpm --filter @gestion-comercial/domain build \
  && pnpm --filter @gestion-comercial/db build \
  && pnpm --filter @gestion-comercial/auth build \
  && pnpm --filter @gestion-comercial/contract build \
  && pnpm --filter @gestion-comercial/api build

FROM node:24-slim AS runner
ENV NODE_ENV=production
WORKDIR /app
RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nestjs \
  && mkdir -p /var/lib/gestion-comercial/reports \
  && chown -R nestjs:nodejs /var/lib/gestion-comercial/reports \
  && chmod 700 /var/lib/gestion-comercial/reports
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=builder /app/apps/api/package.json ./apps/api/package.json
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=prod-deps /app/packages/domain/node_modules ./packages/domain/node_modules
COPY --from=builder /app/packages/domain/package.json ./packages/domain/package.json
COPY --from=builder /app/packages/domain/dist ./packages/domain/dist
COPY --from=prod-deps /app/packages/db/node_modules ./packages/db/node_modules
COPY --from=builder /app/packages/db/package.json ./packages/db/package.json
COPY --from=builder /app/packages/db/dist ./packages/db/dist
COPY --from=builder /app/packages/db/drizzle ./packages/db/drizzle
COPY --from=prod-deps /app/packages/auth/node_modules ./packages/auth/node_modules
COPY --from=builder /app/packages/auth/package.json ./packages/auth/package.json
COPY --from=builder /app/packages/auth/dist ./packages/auth/dist
COPY --from=prod-deps /app/packages/contract/node_modules ./packages/contract/node_modules
COPY --from=builder /app/packages/contract/package.json ./packages/contract/package.json
COPY --from=builder /app/packages/contract/dist ./packages/contract/dist
USER nestjs
EXPOSE 3001
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3001/api/v1/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/api/dist/main.js"]
