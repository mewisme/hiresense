FROM node:24-bookworm-slim@sha256:2fe369e969550cde8e867afc3fe370b260140cab4a23d467074295b42163d553 AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN apt-get update && apt-get install -y --no-install-recommends g++ make openssl python3 && rm -rf /var/lib/apt/lists/* \
  && corepack enable && corepack prepare pnpm@12.4.1 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY packages/types/package.json packages/types/package.json
COPY packages/eslint-config/package.json packages/eslint-config/package.json
COPY packages/tsconfig/package.json packages/tsconfig/package.json
RUN pnpm install --frozen-lockfile --filter @hiresense/api...

FROM base AS builder
COPY --from=deps /app /app
COPY apps/api apps/api
COPY packages/types packages/types
COPY packages/eslint-config packages/eslint-config
COPY packages/tsconfig packages/tsconfig
ENV DATABASE_URL=postgresql://postgres:postgres@postgres:5432/hiresense
RUN pnpm --filter @hiresense/types build && pnpm --filter @hiresense/api prisma:generate && pnpm --filter @hiresense/api build
RUN pnpm --filter @hiresense/api deploy --prod /prod/api

FROM builder AS migration
ENV NODE_ENV=production
CMD ["pnpm", "--filter", "@hiresense/api", "prisma:migrate"]

FROM node:24-bookworm-slim@sha256:2fe369e969550cde8e867afc3fe370b260140cab4a23d467074295b42163d553 AS runner
ENV NODE_ENV=production
ENV TZ=UTC
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
COPY --chown=node:node --from=builder /prod/api ./
USER node
EXPOSE 4000 4100
CMD ["node", "dist/main.js"]
