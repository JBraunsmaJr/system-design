# Images for local development only: npm run stack (scripts/dev-stack.ts).
# Nothing here is published. OS packages are upgraded as in the published
# images; `docker compose build --no-cache --pull` picks up later fixes.

# ---- The dev servers: Vite for the editor, VitePress for the docs ----
# Dependencies only. The source is mounted over /app when this runs, so an
# edit needs no rebuild; a changed lockfile does.
FROM node:26.15.1-alpine AS frontend
RUN apk upgrade --no-cache
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY docs-site/package.json docs-site/package-lock.json ./docs-site/
RUN npm --prefix docs-site ci

# ---- nginx, in front of the dev servers ----
# It writes env-config.js with the same script as the published image, so the
# editor is configured the way a deployment is.
FROM nginx:stable-alpine AS proxy
RUN apk upgrade --no-cache
COPY docker/dev/nginx.conf /etc/nginx/conf.d/default.conf
COPY docker/docker-entrypoint.d/40-env-config.sh /docker-entrypoint.d/
RUN sed -i 's/\r$//' /docker-entrypoint.d/40-env-config.sh && \
    chmod +x /docker-entrypoint.d/40-env-config.sh
