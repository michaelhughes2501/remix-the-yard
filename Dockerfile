# syntax=docker/dockerfile:1
# Production image: Express API (server.ts) serving the built SPA from dist/.
# Needs DATABASE_URL at runtime (or DB_DRIVER=pglite for a throwaway database).
# Behind a TLS-intercepting proxy or antivirus: docker build --secret id=ca,src=/path/to/ca.crt .
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=secret,id=ca,required=false \
    NODE_EXTRA_CA_CERTS=$([ -f /run/secrets/ca ] && echo /run/secrets/ca) npm ci --include=dev --no-audit --no-fund

FROM node:22-alpine AS builder
WORKDIR /app
ARG VITE_NEON_AUTH_URL=""
ARG VITE_GOOGLE_MAPS_PLATFORM_KEY=""
ENV VITE_NEON_AUTH_URL=$VITE_NEON_AUTH_URL VITE_GOOGLE_MAPS_PLATFORM_KEY=$VITE_GOOGLE_MAPS_PLATFORM_KEY
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY --from=deps /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY package.json package-lock.json server.ts tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
COPY migrations ./migrations
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
    CMD wget --quiet --tries=1 --spider http://127.0.0.1:3000/ || exit 1
CMD ["npx", "tsx", "server.ts"]
