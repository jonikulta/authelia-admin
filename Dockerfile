# syntax=docker/dockerfile:1
ARG NODE_IMAGE=node:22-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298
ARG AUTHELIA_IMAGE=authelia/authelia:4.39.28@sha256:bd97cff4fcbf715b5ff1f9ae286afbe6033afce385302520b0368122d43a6f54
FROM ${AUTHELIA_IMAGE} AS validator

FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts --no-fund --no-audit
COPY public/index.html ./public/
COPY ui/ ./ui/
RUN npm run build
RUN npm prune --omit=dev --ignore-scripts --no-fund --no-audit

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
USER node

FROM runtime AS control
ARG ADMIN_VERSION=0.1.2
LABEL org.opencontainers.image.title="Authelia Admin Control" \
      org.opencontainers.image.version="${ADMIN_VERSION}" \
      org.opencontainers.image.description="Docker control proxy for one Authelia container"
COPY server/proxy.js ./server/
EXPOSE 8081
CMD ["node", "server/proxy.js"]

FROM runtime AS panel
ARG ADMIN_VERSION=0.1.2
ENV ADMIN_VERSION=${ADMIN_VERSION}
LABEL org.opencontainers.image.title="Authelia Admin Panel" \
      org.opencontainers.image.version="${ADMIN_VERSION}" \
      org.opencontainers.image.description="Configuration review, backups and gated restarts for Authelia"
COPY --from=validator /app/authelia /usr/local/bin/authelia
RUN authelia config validate --help > /dev/null
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/public ./public
COPY server/config.js server/icons.js server/main.js server/proxy.js server/runtime.js server/store.js ./server/
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD ["node","-e","fetch('http://127.0.0.1:8080/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "server/main.js"]
