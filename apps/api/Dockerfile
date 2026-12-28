# API image (production). Runs as the unprivileged node user. Built from the repository root:
# docker build -f apps/api/Dockerfile .
FROM node:24-bookworm-slim
WORKDIR /app
ENV CI=true
RUN npm install -g pnpm@10 && chown node:node /app
USER node
COPY --chown=node:node package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY --chown=node:node apps/api/package.json apps/api/
COPY --chown=node:node packages/shared/package.json packages/shared/
COPY --chown=node:node packages/netguard/package.json packages/netguard/
RUN pnpm install --frozen-lockfile --filter @openhood/api...
COPY --chown=node:node apps/api apps/api
COPY --chown=node:node packages/shared packages/shared
COPY --chown=node:node packages/netguard packages/netguard
ENV NODE_ENV=production
WORKDIR /app/apps/api
EXPOSE 3001
CMD ["pnpm", "exec", "tsx", "src/main.ts"]
