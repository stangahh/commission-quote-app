# syntax=docker/dockerfile:1

# Base image pinned by tag and multi-arch index digest (covers linux/amd64 and linux/arm64).
# To bump: docker buildx imagetools inspect node:24-alpine   # copy the top-level "Digest:"
# then update the digest in this ARG (and the FROM line in vendor-edge/Dockerfile) to match.
ARG NODE_IMAGE=node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5

# deps: install exactly what the lockfile says (dev deps included; the build needs them).
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# build: the generated vendor client is committed, so no `npm run generate` here.
# Vendor settings are read at request time, so the build needs no VENDOR_* env.
FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# public/ is optional in Next.js; make sure it exists so the runtime COPY can't fail.
RUN mkdir -p public && npm run build

# runtime: only the standalone server (it bundles its own traced node_modules).
FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NEXT_TELEMETRY_DISABLED=1
# The app is root-owned and only readable by `node`, so the server can't rewrite its own code.
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
# Mount point for the route-cache tmpfs (see docker-compose.yml).
RUN mkdir -p .next/server/route-cache

USER node
EXPOSE 3000

# `/` is prerendered and makes no vendor call, so this checks the server, not the vendor.
# 127.0.0.1 rather than localhost: the server binds IPv4 and localhost may resolve to ::1.
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO /dev/null http://127.0.0.1:3000/ || exit 1

CMD ["node", "server.js"]
