# Worker image. The base image version must match the playwright npm version in apps/worker.
FROM mcr.microsoft.com/playwright:v1.65.2-noble AS base

WORKDIR /app
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    CI=true

RUN npm install -g pnpm@10

# Manifests first so the dependency layer is cached.
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/shared/package.json packages/shared/
COPY packages/netguard/package.json packages/netguard/
COPY packages/detect/package.json packages/detect/
COPY packages/analyzers/package.json packages/analyzers/
COPY packages/scoring/package.json packages/scoring/
COPY packages/geo/package.json packages/geo/
COPY tests/integration/package.json tests/integration/

# Test image: the whole workspace with dev tools, used to run the browser tests in the same
# Linux, sandbox and seccomp setup as production. Never deployed.
# docker compose -f infra/docker-compose.yml --profile test run --rm worker-test
FROM base AS test
RUN pnpm install --frozen-lockfile
COPY . .
RUN chown -R pwuser:pwuser /app
USER pwuser
CMD ["pnpm", "test:browser"]

# Runtime image: the worker and the packages it needs.
FROM base AS runtime
RUN pnpm install --frozen-lockfile --filter @xray/worker...
COPY tsconfig.base.json ./
COPY apps/worker apps/worker
COPY packages packages
# Never run Chrome as root: the sandbox must stay on.
RUN chown -R pwuser:pwuser /app
USER pwuser
WORKDIR /app/apps/worker
CMD ["pnpm", "exec", "tsx", "src/main.ts"]
