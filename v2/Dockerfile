# syntax=docker/dockerfile:1

# The whole new site in one image: the built pages (dist/) and the server that hands them out together with /api, the
# live WebSocket, token pictures and share cards (api/). Build context: v2/.
#
# Everything is set when the container starts (api/.env.example lists it), but for the VITE_* values below: they are
# written into the pages.

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY api/package.json api/package-lock.json ./api/
RUN npm ci --no-audit --no-fund && npm ci --prefix api --no-audit --no-fund
COPY . .
# The quantum contracts, to try a deployment before its addresses are written into src/config/contracts.ts.
ARG VITE_QUANTUM_VAULT_FACTORY=
ARG VITE_QUANTUM_KEYS=
ENV VITE_QUANTUM_VAULT_FACTORY=$VITE_QUANTUM_VAULT_FACTORY VITE_QUANTUM_KEYS=$VITE_QUANTUM_KEYS
# V8 takes its heap limit from the machine's memory, which is too little for the build on a small one.
ARG NODE_BUILD_HEAP_MB=2048
RUN NODE_OPTIONS="--max-old-space-size=$NODE_BUILD_HEAP_MB" npm run build && npm run build --prefix api

FROM node:22-bookworm-slim
# Share cards are drawn from SVG, so their text needs the fonts here: Inter, Chinese and Japanese, emoji.
RUN apt-get update \
  && apt-get install -y --no-install-recommends fontconfig fonts-inter fonts-wqy-microhei fonts-noto-color-emoji \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 STATIC_DIR=/app/dist DATA_DIR=/data UPLOAD_DIR=/data/uploads IMAGE_DIR=/data/images
COPY --from=build /app/dist ./dist
COPY --from=build /app/api/dist ./api/dist
# The server is one bundle; of the packages it only needs sharp at run time, and what sharp itself is made of.
COPY --from=build /app/api/node_modules/sharp ./api/node_modules/sharp
COPY --from=build /app/api/node_modules/@img ./api/node_modules/@img
COPY --from=build /app/api/node_modules/detect-libc ./api/node_modules/detect-libc
COPY --from=build /app/api/node_modules/semver ./api/node_modules/semver
RUN node -e "require('./api/node_modules/sharp')"
# A new volume takes over the owner of the folder it covers, and the server doesn't run as root.
RUN mkdir -p /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--no-warnings", "api/dist/server.mjs"]
