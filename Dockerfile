# syntax=docker/dockerfile:1
# Keep these in step with mise.toml and package.json (DECISIONS.md section 3).
ARG NODE_VERSION=24.22.3
ARG PNPM_VERSION=12.21.0
ARG CADDY_VERSION=2.11.9
# distroless/nodejs24 ships Node 24.22.3 at this digest; bump both together.
ARG DISTROLESS_NODE=gcr.io/distroless/nodejs24-debian13:nonroot@sha256:6abfcb367ebc291572c774c1592a986be2ab26a2486f73093401327495a5962a

FROM node:${NODE_VERSION}-slim AS deps
ARG PNPM_VERSION
# `prepare` would otherwise try to install git hooks inside the image.
ENV VP_GIT_HOOKS=0
RUN npm install --global pnpm@${PNPM_VERSION}
WORKDIR /repo
# Only the lockfile, so the download layer survives source edits.
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --frozen-lockfile --offline

# One stage per app, so building one target never waits on the other's build.
FROM deps AS server-build
RUN pnpm --filter @stream-lan/server build

FROM deps AS web-build
RUN pnpm --filter @stream-lan/web build

FROM caddy:${CADDY_VERSION}-alpine AS caddy

# The bundle inlines every dependency, so Node alone runs it.
FROM ${DISTROLESS_NODE} AS server
ENV NODE_ENV=production
WORKDIR /app
COPY --from=server-build /repo/web/apps/server/dist/ ./dist/
CMD ["dist/index.mjs"]

# The caddy binary is static; scratch drops the Alpine userland around it. It runs as
# root because /data, where the local CA lives, belongs to root.
FROM scratch AS web
ENV XDG_CONFIG_HOME=/config XDG_DATA_HOME=/data WEB_ROOT=/srv
COPY --from=caddy /usr/bin/caddy /usr/bin/caddy
COPY --from=caddy /config /config
COPY --from=caddy /data /data
COPY --from=caddy /tmp /tmp
COPY --from=caddy /etc/ssl/certs /etc/ssl/certs
COPY --from=caddy /etc/mime.types /etc/mime.types
COPY web/caddy/docker.Caddyfile /etc/caddy/Caddyfile
COPY web/caddy/routes /etc/caddy/routes
COPY --from=web-build /repo/web/apps/web/dist /srv
CMD ["/usr/bin/caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
