# Stage 2 (private VPS) image for the API. Not deployed anywhere; built locally to verify only.
FROM node:24.24.0-slim AS deps
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=1
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .node-version ./
COPY apps/api/package.json apps/api/

FROM deps AS build
RUN pnpm install --frozen-lockfile --filter @istyles/api
COPY apps/api apps/api
RUN cd apps/api && pnpm prisma generate && pnpm build
# Target of the one-shot "migrate" service (needs the prisma CLI, a dev dependency).
WORKDIR /repo/apps/api

FROM deps AS prod-deps
RUN pnpm install --frozen-lockfile --prod --filter @istyles/api

FROM node:24.24.0-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prod-deps /repo/node_modules ./node_modules
COPY --from=build /repo/apps/api/dist ./dist
COPY --from=build /repo/apps/api/package.json ./
# named volume inherits this ownership on first mount, so the non-root user can write encrypted assets
RUN mkdir -p /data/storage && chown node:node /data/storage
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/src/main.js"]
