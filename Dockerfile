# Dockerfile - P2-5 Docker + CI/CD ready
# Multi-stage build for Loginex TMS

FROM node:22-alpine AS base

# Dependencies stage
FROM base AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /app
COPY package.json package-lock.json* ./
COPY prisma ./prisma/
COPY scripts ./scripts/
# Строго по lock-файлу: сборка с «как получилось» — не продакшен-сборка.
# postinstall (prisma generate) оставляем: без клиента сборка не соберётся.
RUN npm ci --frozen-lockfile

# Builder stage
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Generate Prisma client (offline-safe). Схема выбирается по DATABASE_URL:
# для PostgreSQL передайте DATABASE_URL как build-arg (см. docs/vercel-supabase.md).
ARG DATABASE_URL=""
RUN node scripts/prisma-schema.mjs generate || echo "prisma generate skipped"

# Build Next.js
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build:safe

# Runner stage
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

# Copy built assets
COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder /app/prisma ./prisma
# /api/docs читает docs/openapi.yaml с диска во время выполнения — каталог нужен и в раннере
COPY --from=builder /app/docs ./docs
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma

# For SQLite dev, copy db if exists (optional)
# COPY --from=builder /app/dev.db ./dev.db

# Локальное хранилище фото пишет сюда: каталог обязан быть доступен nextjs
# (том из docker-compose монтируется поверх и сохраняет владельца точки монтирования)
RUN mkdir -p /app/public/uploads && chown -R nextjs:nodejs /app/public/uploads

USER nextjs

EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider "http://localhost:3000/api/health?check=live" || exit 1

CMD ["node", "server.js"]
