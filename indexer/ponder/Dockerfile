# syntax=docker/dockerfile:1

# XLaunch indexer (Ponder).
#
# Reads the chain continuously and serves GraphQL. Unlike the web image nothing
# here is baked in — the factory addresses, start block, RPC list and database
# URL are all read at runtime.

FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production PORT=42069

COPY --from=deps /app/node_modules ./node_modules
COPY . .

RUN addgroup -g 1001 -S nodejs && adduser -S ponder -u 1001 \
    && chown -R ponder:nodejs /app
USER ponder

EXPOSE 42069
# `ponder start` is the production command: no file watching, and it refuses to
# boot without an explicit DATABASE_SCHEMA.
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:42069/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npx", "ponder", "start"]
