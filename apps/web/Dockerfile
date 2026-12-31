FROM node:24-slim AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@12.23.0 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json ./apps/web/
COPY packages/copy/package.json ./packages/copy/
COPY packages/ui-web/package.json ./packages/ui-web/
COPY packages/api-client/package.json ./packages/api-client/
COPY packages/domain/package.json ./packages/domain/
RUN pnpm install --frozen-lockfile --filter @gestion-comercial/web...

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/web/node_modules ./apps/web/node_modules
COPY --from=deps /app/packages ./packages
COPY tsconfig.base.json package.json pnpm-workspace.yaml ./
COPY packages/copy ./packages/copy
COPY packages/domain ./packages/domain
COPY packages/ui-web ./packages/ui-web
COPY packages/api-client ./packages/api-client
COPY apps/web ./apps/web
ARG API_INTERNAL_URL=http://api:3001
ENV API_INTERNAL_URL=$API_INTERNAL_URL
RUN pnpm --filter @gestion-comercial/domain build \
  && pnpm --filter @gestion-comercial/copy build \
  && pnpm --filter @gestion-comercial/api-client build \
  && pnpm --filter @gestion-comercial/web build

FROM node:24-slim AS runner
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
WORKDIR /app
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs
COPY --from=builder /app/apps/web/.next/standalone ./
COPY --from=builder /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder /app/apps/web/public ./apps/web/public
USER nextjs
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/login').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/web/server.js"]
