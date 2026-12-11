FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY next.config.ts tsconfig.json ./
COPY src ./src
COPY public ./public
COPY migrations ./migrations
# The tsconfig also lists the agent and tests; neither is needed to build the web app.
RUN npm run build

FROM node:24-bookworm-slim
# LibreOffice converts Word files; the fonts keep their layout close to the original.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libreoffice-writer-nogui fonts-liberation fonts-crosextra-carlito fonts-crosextra-caladea fonts-noto-core \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json /app/package-lock.json ./
RUN npm ci
COPY --from=build /app/.next ./.next
COPY --from=build /app/src ./src
COPY --from=build /app/public ./public
COPY --from=build /app/migrations ./migrations
COPY next.config.ts ./
RUN mkdir -p /var/printly/files && chown -R node:node /var/printly /app/.next
USER node
EXPOSE 3100
CMD ["npm", "run", "start"]
