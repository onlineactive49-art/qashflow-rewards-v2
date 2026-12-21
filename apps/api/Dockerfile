# syntax=docker/dockerfile:1.7
FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && corepack prepare pnpm@12.21.0 --activate

FROM base AS builder
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
RUN pnpm install --frozen-lockfile --filter @qashflow/shared --filter @qashflow/api

COPY packages/shared ./packages/shared
COPY apps/api ./apps/api
RUN pnpm --filter @qashflow/shared build && pnpm --filter @qashflow/api build

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PRIVATE_VAULT_DIR=/app/storage_vault
COPY --from=builder --chown=node:node /app/package.json /app/pnpm-workspace.yaml /app/pnpm-lock.yaml ./
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder --chown=node:node /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder --chown=node:node /app/apps/api/package.json ./apps/api/package.json
COPY --from=builder --chown=node:node /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=builder --chown=node:node /app/apps/api/dist ./apps/api/dist
COPY --from=builder --chown=node:node /app/apps/api/migrations ./apps/api/migrations
COPY --chown=node:node scripts/verify-trial-balance.mjs ./scripts/verify-trial-balance.mjs

RUN mkdir -p /app/storage_vault && chown -R node:node /app/storage_vault
USER node
EXPOSE 4000
CMD ["node", "apps/api/dist/main.js"]
