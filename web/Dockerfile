# syntax=docker/dockerfile:1

# deps: install exactly what the lockfile says (dev deps included; the build needs them).
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# build: the generated vendor client is committed, so no `npm run generate` here.
# Vendor settings are read at request time, so the build needs no VENDOR_* env.
FROM node:24-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# public/ is optional in Next.js; make sure it exists so the runtime COPY can't fail.
RUN mkdir -p public && npm run build

# runtime: only the standalone server (it bundles its own traced node_modules).
FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public

USER node
EXPOSE 3000

# `/` is prerendered and makes no vendor call, so this checks the server, not the vendor.
# 127.0.0.1 rather than localhost: the server binds IPv4 and localhost may resolve to ::1.
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO /dev/null http://127.0.0.1:3000/ || exit 1

CMD ["node", "server.js"]
