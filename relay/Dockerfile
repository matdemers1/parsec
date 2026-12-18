# The Parsec relay (PARSEC-T-23.5): one bundled file on Node, for arm64 (Raspberry Pi) and amd64.
# Build from the repository root: docker build -f relay/Dockerfile .
# The bundle is plain JavaScript, so it's built once on the build machine and copied into each architecture's image.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run build:relay

FROM node:22-alpine
ENV NODE_ENV=production PARSEC_RELAY_DATA=/data
WORKDIR /app
COPY --from=build /app/dist/relay.js ./relay.js
RUN printf '#!/bin/sh\nexec node /app/relay.js "$@"\n' > /usr/local/bin/parsec-relay && chmod +x /usr/local/bin/parsec-relay \
  && mkdir -p /data && chown node:node /data
USER node
VOLUME /data
# The setup page. Printers are found by their broadcasts on UDP 2021, so run it with --network host.
EXPOSE 8796
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- "http://127.0.0.1:${PARSEC_RELAY_PORT:-8796}/api/status" >/dev/null || exit 1
CMD ["node", "/app/relay.js"]
