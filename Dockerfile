FROM node:26-bookworm-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY index.html tsconfig.json vite.config.ts ./
COPY public ./public
COPY shared ./shared
COPY src ./src
COPY server ./server

RUN npm run build

FROM node:26-bookworm-slim AS runtime

ENV NODE_ENV=production \
    PORT=4173 \
    HOST=0.0.0.0 \
    SHOWCASE_DB_PATH=/data/showcase.sqlite

WORKDIR /app

COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
COPY --from=build /app/shared ./shared
COPY scripts/backup-db.mjs ./scripts/backup-db.mjs
COPY scripts/check-health.mjs ./scripts/check-health.mjs
COPY scripts/check-backup-age.mjs ./scripts/check-backup-age.mjs
COPY scripts/check-system.mjs ./scripts/check-system.mjs
COPY scripts/send-alert.mjs ./scripts/send-alert.mjs

RUN mkdir -p /data /backups /state && chown -R node:node /data /backups /state /app

USER node

VOLUME ["/data", "/backups", "/state"]
EXPOSE 4173

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4173/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server/index.mjs"]
