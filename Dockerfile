FROM node:22-alpine AS build
RUN apk add --no-cache openssl

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json* ./
RUN npm ci --include=dev && npm cache clean --force

COPY . .
# Production database is Postgres: generate the client from the Postgres schema.
RUN npx prisma generate --schema prisma-postgres/schema.prisma && npm run build

FROM node:22-alpine
RUN apk add --no-cache openssl

WORKDIR /app
ENV NODE_ENV=production

COPY --from=build /app /app
RUN npm prune --omit=dev && npm cache clean --force

EXPOSE 3000
CMD ["npm", "run", "docker-start"]
