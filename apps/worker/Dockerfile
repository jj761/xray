# Worker image. The base image version must match the playwright npm version in apps/worker.
FROM mcr.microsoft.com/playwright:v1.65.2-noble AS base

WORKDIR /app
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    CI=true

RUN npm install -g pnpm@10

# Everything below runs as the unprivileged user, so Chrome never runs as root and the sandbox
# stays on. Files are copied with that owner instead of a recursive chown afterwards, which
# took minutes over node_modules.
RUN chown pwuser:pwuser /app
USER pwuser

# Manifests first so the dependency layer is cached.
COPY --chown=pwuser:pwuser package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY --chown=pwuser:pwuser apps/api/package.json apps/api/
COPY --chown=pwuser:pwuser apps/web/package.json apps/web/
COPY --chown=pwuser:pwuser apps/worker/package.json apps/worker/
COPY --chown=pwuser:pwuser packages/shared/package.json packages/shared/
COPY --chown=pwuser:pwuser packages/netguard/package.json packages/netguard/
COPY --chown=pwuser:pwuser packages/detect/package.json packages/detect/
COPY --chown=pwuser:pwuser packages/analyzers/package.json packages/analyzers/
COPY --chown=pwuser:pwuser packages/scoring/package.json packages/scoring/
COPY --chown=pwuser:pwuser packages/geo/package.json packages/geo/
COPY --chown=pwuser:pwuser tests/integration/package.json tests/integration/
COPY --chown=pwuser:pwuser bench/package.json bench/

# Test image: the whole workspace with dev tools, used to run the browser tests in the same
# Linux, sandbox and seccomp setup as production. Never deployed.
# docker compose -f infra/docker-compose.yml --profile test run --rm worker-test
FROM base AS test
RUN pnpm install --frozen-lockfile
COPY --chown=pwuser:pwuser . .
CMD ["pnpm", "test:browser"]

# Runtime image: the worker and the packages it needs.
FROM base AS runtime
RUN pnpm install --frozen-lockfile --filter @openhood/worker...
COPY --chown=pwuser:pwuser tsconfig.base.json ./
COPY --chown=pwuser:pwuser apps/worker apps/worker
COPY --chown=pwuser:pwuser packages packages
WORKDIR /app/apps/worker
CMD ["pnpm", "exec", "tsx", "src/main.ts"]
