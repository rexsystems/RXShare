FROM node:22-slim AS builder

WORKDIR /app

# Install build dependencies for native modules (better-sqlite3, sharp)
RUN apt-get update && apt-get install -y python3 make g++ && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json .npmrc ./
RUN npm ci

COPY . .
RUN npm run build

# Drop dev dependencies here, where the toolchain for native modules (better-sqlite3, sharp) exists
RUN npm prune --omit=dev

# The smart search runtime comes with builds for every system; keep the one for this image
RUN cd node_modules/onnxruntime-node/bin/napi-v*/ && for os in *; do for arch in "$os"/*; do \
      [ "$arch" = "linux/$(node -p process.arch)" ] || rm -rf "$arch"; done; done

# --- Production ---
FROM node:22-slim

WORKDIR /app

# ffmpeg makes video thumbnails and reads their length, date and place
RUN apt-get update && apt-get install -y --no-install-recommends openssl ffmpeg && rm -rf /var/lib/apt/lists/*

# Models for smart search and People. They change rarely, so this layer stays the same from one version to the next.
COPY --from=ghcr.io/rexsystems/rxshare:models-1 / ./models/

COPY package.json package-lock.json .npmrc server.js ./
COPY --from=builder /app/node_modules ./node_modules

COPY --from=builder /app/build ./build
COPY --from=builder /app/public ./public
COPY workers ./workers

RUN mkdir -p /app/data

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/system-settings/public').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
