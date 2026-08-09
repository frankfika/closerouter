FROM node:25-alpine AS build

WORKDIR /app
RUN npm install --global pnpm@11.20.0

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY web/package.json web/
RUN pnpm install --frozen-lockfile

COPY src src
COPY web web
RUN pnpm build

FROM node:25-alpine AS runtime

WORKDIR /app
ENV NODE_ENV=production \
    CLOSEROUTER_HOST=0.0.0.0 \
    CLOSEROUTER_PORT=8787 \
    CLOSEROUTER_DATABASE=/data/closerouter.db \
    CLOSEROUTER_ALLOW_REMOTE=true

RUN mkdir -p /data && chown node:node /data
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/web/dist ./web/dist
COPY --from=build --chown=node:node /app/package.json ./package.json

USER node
EXPOSE 8787
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8787/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]

CMD ["node", "dist/index.js"]
