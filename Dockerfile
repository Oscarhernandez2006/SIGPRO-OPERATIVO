# Imagen de la API (NestJS + Prisma) de SIGPRO Operativo, para Dokploy.
# Contexto de build: raíz del monorepo  ->  docker build .
# Node 22: pnpm 11 (la versión que declara package.json) lo exige.
FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

RUN npm install -g pnpm@11.25.0

WORKDIR /app

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json .npmrc tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY packages/database/package.json packages/database/
COPY packages/shared/package.json packages/shared/

# Solo la API y sus dependencias de workspace (evita descargar Electron, Vite, etc.).
RUN pnpm install --frozen-lockfile --filter "@sigpro-operativo/api..."

COPY packages/database packages/database
COPY packages/shared packages/shared
COPY apps/api apps/api

RUN pnpm --filter @sigpro-operativo/database generate \
  && pnpm --filter @sigpro-operativo/shared build \
  && pnpm --filter @sigpro-operativo/api build

ENV NODE_ENV=production
ENV API_PORT=3001
EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.API_PORT || 3001) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

WORKDIR /app/apps/api
CMD ["node", "dist/main.js"]