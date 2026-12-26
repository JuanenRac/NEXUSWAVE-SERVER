# NEXUSWAVE-SERVER container build. Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
FROM node:25-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --ignore-scripts
COPY src ./src
RUN npm run build

FROM node:25-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NEXUSWAVE_HOST=0.0.0.0 NEXUSWAVE_PORT=18190 NEXUSWAVE_ALLOW_OPEN_READ=1
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY --from=build /app/dist ./dist
USER node
EXPOSE 18190
CMD ["node", "dist/server.mjs"]
