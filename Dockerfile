# syntax=docker/dockerfile:1

# =============================================================================
# Stage 1: Install dependencies & compile better-sqlite3 native addon
# =============================================================================
FROM node:22-alpine AS deps
WORKDIR /app

RUN apk add --no-cache python3 make g++

COPY package.json package-lock.json ./
RUN npm ci

# =============================================================================
# Stage 2: Build standalone Next.js production bundle
# =============================================================================
FROM node:22-alpine AS builder
WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1

COPY --from=deps /app/node_modules ./node_modules
COPY . .

RUN mkdir -p /app/public && npm run build

# =============================================================================
# Stage 3: Lean non-root runtime image
# =============================================================================
FROM node:22-alpine AS runner
WORKDIR /app

LABEL org.opencontainers.image.title="SlashStudio" \
      org.opencontainers.image.description="Self-hosted, zero-credit-card multimodal AI workspace (chat, image, video) backed by SQLite" \
      org.opencontainers.image.url="https://github.com/omprasanna/SlashStudio" \
      org.opencontainers.image.source="https://github.com/omprasanna/SlashStudio" \
      org.opencontainers.image.licenses="MIT"

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    DATABASE_PATH=/app/data/slashstudio.db \
    MEDIA_DIR=/app/data/media

RUN apk add --no-cache ffmpeg \
 && addgroup --system --gid 1001 nodejs \
 && adduser --system --uid 1001 nextjs \
 && mkdir -p /app/data/media/images /app/data/media/videos /app/data/media/uploads \
 && chown -R nextjs:nodejs /app/data

COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
