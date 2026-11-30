FROM node:24-alpine

WORKDIR /app
ENV NODE_ENV=production

# Zero runtime dependencies: Node 24 runs the TypeScript sources directly via type stripping.
COPY package.json ./
COPY src ./src

USER node
EXPOSE 8081

HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://localhost:8081/healthz || exit 1

CMD ["node", "src/server.ts"]
