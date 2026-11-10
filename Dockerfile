FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
# pdftoppm renders the booklet's step pages (node dist/cli.js booklet).
RUN apk add --no-cache poppler-utils
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY src/db/migrations ./dist/migrations
COPY seed ./seed
USER node
EXPOSE 8795
CMD ["node", "dist/server.js"]
