# Caddy with the built web app. Build from the repository root:
#   docker build -f deploy/web.Dockerfile -t vietexam-web .
# Web files and Caddyfile are in the image, so that a rollback restores both.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS build

WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY apps/web/package.json apps/web/
COPY apps/relay/package.json apps/relay/
COPY apps/desktop/package.json apps/desktop/
COPY apps/mobile/package.json apps/mobile/
RUN npm ci --ignore-scripts --no-audit --no-fund --workspace=apps/web --workspace=packages/core
COPY packages/core ./packages/core
COPY apps/web ./apps/web
RUN npm --workspace=apps/web run build

FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv/web

HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/index.html"]
