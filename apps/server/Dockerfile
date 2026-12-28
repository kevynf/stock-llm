FROM node:26-bookworm-slim AS node-base
RUN npm install --global pnpm@12.21.0
WORKDIR /app
ARG WITH_PYTHON_SDK=0
COPY plugins/python/requirements.txt ./plugins/python/
RUN if [ "$WITH_PYTHON_SDK" = "1" ]; then \
    apt-get update && apt-get install -y --no-install-recommends python3-venv ca-certificates libgomp1 \
    && python3 -m venv .venv && .venv/bin/pip install --no-cache-dir -r plugins/python/requirements.txt \
    && rm -rf /var/lib/apt/lists/*; fi
COPY plugins/python/worker.py ./plugins/python/

FROM node-base AS workspace
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.node.json ./
COPY apps/desktop/package.json ./apps/desktop/
COPY apps/server/package.json ./apps/server/
COPY apps/web/package.json ./apps/web/
COPY packages/agent/package.json ./packages/agent/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/database/package.json ./packages/database/
COPY packages/knowledge/package.json ./packages/knowledge/
COPY packages/stock-data/package.json ./packages/stock-data/

FROM workspace AS development
RUN pnpm install --frozen-lockfile \
    && chown node:node apps/web apps/web/node_modules apps/server apps/server/node_modules packages/* \
    && install -d -o node -g node -m 0700 /var/lib/stockllm
COPY --chown=node:node apps/web/ ./apps/web/
COPY --chown=node:node apps/server/ ./apps/server/
COPY --chown=node:node packages/ ./packages/
COPY skills/ ./skills/
ENV STOCKLLM_STATE_DIR=/var/lib/stockllm
USER node

FROM development AS checks
CMD ["sh", "-ec", "pnpm check && pnpm build"]

FROM workspace AS web-build
RUN pnpm --filter stockllm-frontend... install --frozen-lockfile
COPY packages/contracts/ ./packages/contracts/
COPY apps/web/ ./apps/web/
WORKDIR /app/apps/web
RUN pnpm run build

FROM scratch AS web
COPY --from=web-build /app/apps/web/dist/ /

FROM workspace AS server-build
RUN pnpm --filter stockllm-server... install --frozen-lockfile
COPY packages/ ./packages/
COPY apps/server/tsconfig.json ./apps/server/
COPY apps/server/src/ ./apps/server/src/
RUN pnpm run build:server

FROM workspace AS server-deps
RUN pnpm --filter stockllm-server... install --prod --frozen-lockfile

FROM node-base AS application
ENV NODE_ENV=production
COPY package.json ./
COPY --from=server-deps /app/node_modules/ ./node_modules/
COPY --from=server-deps /app/apps/server/ ./apps/server/
COPY --from=server-deps /app/packages/ ./packages/
COPY --from=server-build /app/packages/agent/dist/ ./packages/agent/dist/
COPY --from=server-build --exclude=sqlite*.js /app/packages/database/dist/ ./packages/database/dist/
COPY --from=server-build /app/packages/knowledge/dist/ ./packages/knowledge/dist/
COPY --from=server-build /app/packages/stock-data/dist/ ./packages/stock-data/dist/
COPY --from=server-build --exclude=desktop.js /app/apps/server/dist/ ./apps/server/dist/

FROM application AS setup
WORKDIR /app/packages/database
COPY packages/database/knowledge.sql ./
COPY packages/database/drizzle/ ./drizzle/
COPY packages/database/market_cache.sql ./
USER node
CMD ["node", "dist/setup.js"]

FROM application AS runtime
COPY skills/ ./skills/
COPY --from=web-build /app/apps/web/dist/ ./apps/web/dist/
WORKDIR /app/apps/server
ENV STOCKLLM_STATE_DIR=/var/lib/stockllm
RUN install -d -o node -g node -m 0700 /var/lib/stockllm
USER node
EXPOSE 8768
CMD ["node", "dist/main.js"]
