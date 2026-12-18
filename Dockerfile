# Image du TMS pour le VPS. La compilation se fait ici (ou sur GitHub Actions), jamais en direct sur le VPS.
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# Outils : migrations et données de départ (tsx + sources). Utilisé par le service « tools » de docker-compose.
FROM deps AS tools
COPY . .

FROM tools AS build
# Valeurs factices : la compilation ne se connecte à aucune base.
ENV DATABASE_URL=postgres://build:build@localhost:5432/build \
    BETTER_AUTH_SECRET=build-only-secret-not-used-at-runtime-000 \
    NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 UPLOAD_DIR=/data/uploads
# Chromium pour les PDF (playwright-core ne télécharge aucun navigateur).
RUN apk add --no-cache chromium font-noto
ENV CHROMIUM_PATH=/usr/bin/chromium
RUN addgroup -S tms && adduser -S tms -G tms && mkdir -p /data/uploads && chown tms:tms /data/uploads
COPY --from=build --chown=tms:tms /app/.next/standalone ./
COPY --from=build --chown=tms:tms /app/node_modules/playwright-core ./node_modules/playwright-core
COPY --from=build --chown=tms:tms /app/.next/static ./.next/static
COPY --from=build --chown=tms:tms /app/public ./public
USER tms
EXPOSE 3000
CMD ["node", "server.js"]
