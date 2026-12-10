FROM node:22-alpine AS base
WORKDIR /app
RUN apk add --no-cache openssl && corepack enable

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY prisma ./prisma
COPY prisma.config.ts ./
# prisma.config.ts requires DATABASE_URL to be set even for `generate`, which
# never connects to a database — a placeholder is enough at build time.
ENV DATABASE_URL="postgresql://build:build@localhost:5432/build"
RUN pnpm prisma:generate

COPY tsconfig.json ./
COPY src ./src
RUN pnpm build && node --input-type=module -e "await import('./dist/prisma-client.js')"

FROM node:22-alpine
WORKDIR /app
RUN apk add --no-cache openssl && corepack enable
ENV NODE_ENV=production

COPY --from=base /app/node_modules ./node_modules
COPY --from=base /app/dist ./dist
COPY --from=base /app/prisma ./prisma
COPY prisma.config.ts package.json pnpm-lock.yaml ./

EXPOSE 3000

CMD ["sh", "-c", "pnpm prisma:deploy && node dist/server.js"]
