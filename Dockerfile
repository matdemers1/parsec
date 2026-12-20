# Alpine pinned: 3.25 dropped postgresql16-client, and pg_dump 17's output doesn't restore into the Postgres 16 we run
# (it sets transaction_timeout). Move both stages together, and only to an Alpine with postgresql16-client, or when
# Postgres itself moves to 17.
FROM node:22-alpine3.23 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine3.23
WORKDIR /app
ENV NODE_ENV=production
# pdftoppm renders the booklet's step pages (node dist/cli.js booklet). pg_dump, psql and restic are for the backup
# service and restores (node dist/cli.js backup …, PARSEC-T-36.2).
RUN apk add --no-cache poppler-utils postgresql16-client restic
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY src/db/migrations ./dist/migrations
COPY seed ./seed
# The hosted image (docker build --build-arg PARSEC_EDITION=hosted) carries none of the v1 build's data: its parts
# list, booklet step map and slice tables are the owner's LEGO build (PARSEC-T-24.2). Bambu's printers, profiles and
# filament colours stay.
ARG PARSEC_EDITION=self
ENV PARSEC_EDITION=$PARSEC_EDITION
RUN if [ "$PARSEC_EDITION" = hosted ]; then \
      cd seed && rm -f print-order.md booklet-steps.json oriented_250.json standard_250_300.json strength_250_300.json strength_200.json; \
    fi
USER node
EXPOSE 8795
CMD ["node", "dist/server.js"]
