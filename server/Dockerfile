# syntax=docker/dockerfile:1
# Build context is the REPO ROOT (the image needs server/ and content/dist/catalog.json):
#   docker build -f server/Dockerfile -t its-possible-server .
# docker-compose.yml at the repo root already does this.

# ---- Stage 1: compile TypeScript ----
FROM node:22-alpine AS build
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server/tsconfig.json ./
COPY server/src ./src
RUN npm run build

# ---- Stage 2: runtime ----
FROM node:22-alpine
ENV NODE_ENV=production
# Keep the repo layout: the server resolves the catalog at
# path.resolve(__dirname, '../../content/dist/catalog.json') from /app/server/dist.
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/server/dist ./dist
COPY content/dist/catalog.json /app/content/dist/catalog.json

# Files stay root-owned (read-only for the app); the process runs unprivileged.
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://localhost:4000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]
