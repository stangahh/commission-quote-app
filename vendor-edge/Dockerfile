# Pinned by tag and multi-arch index digest (covers linux/amd64 and linux/arm64); keep it in
# step with web/Dockerfile. To bump: docker buildx imagetools inspect node:24-alpine
# and copy the top-level "Digest:".
FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5

WORKDIR /app
ENV NODE_ENV=production

# Zero runtime dependencies: Node 24 runs the TypeScript sources directly via type stripping.
# Files stay root-owned; the server runs as `node` and only needs to read them.
COPY package.json ./
COPY src ./src

USER node
EXPOSE 8081

HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://localhost:8081/healthz || exit 1

CMD ["node", "src/server.ts"]
