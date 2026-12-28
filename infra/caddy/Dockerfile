# Production proxy image: builds the site, then serves it with Caddy (PLAN.md section 15.2).
# Built from the repository root: docker build -f infra/caddy/Dockerfile .
FROM node:24-bookworm-slim AS site
WORKDIR /app
ENV CI=true
RUN npm install -g pnpm@10
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/scoring/package.json packages/scoring/
COPY packages/netguard/package.json packages/netguard/
RUN pnpm install --frozen-lockfile --filter @openhood/web...
COPY apps/web apps/web
COPY packages/shared packages/shared
COPY packages/scoring packages/scoring
COPY packages/netguard packages/netguard
COPY scripts/csp.ts scripts/
# The Methodology and Scanner pages render these docs.
COPY docs/scoring.md docs/scanner-policy.md docs/
# The opt out address is part of the built pages (apps/web, PrivacyPage and ScannerPage).
ARG VITE_CONTACT_EMAIL=
ENV VITE_CONTACT_EMAIL=$VITE_CONTACT_EMAIL
RUN pnpm --filter @openhood/web build \
  && pnpm exec tsx scripts/csp.ts apps/web/dist /tmp/csp.txt \
  && printf 'header Content-Security-Policy "%s"\n' "$(cat /tmp/csp.txt)" > /tmp/csp.caddy \
  && find apps/web/dist -name '*.map' -delete

FROM caddy:2-alpine
COPY infra/caddy/Caddyfile /etc/caddy/Caddyfile
COPY --from=site /tmp/csp.caddy /etc/caddy/csp.caddy
COPY --from=site /app/apps/web/dist /srv
# Fails the build, not the server, on a Caddyfile mistake.
RUN SITE_ADDRESS=example.com caddy validate --adapter caddyfile --config /etc/caddy/Caddyfile
