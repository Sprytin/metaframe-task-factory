# The server and the built UI on one port, with the engines agents work through (claude, codex).
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev
# a clone made under a strict umask is closed to others, and the server runs as node
RUN chmod -R a+rX package.json dist server src locales

FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates bzip2 curl && rm -rf /var/lib/apt/lists/*
RUN npm install -g --no-audit --no-fund @anthropic-ai/claude-code @openai/codex && npm cache clean --force
# a new volume takes its owner from here; the engines keep a person's sign-in in the home folder, so it is in the volume too
RUN mkdir -p /data/home && chown -R node:node /data
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/package.json ./
COPY --from=build /app/server ./server
COPY --from=build /app/src ./src
COPY --from=build /app/locales ./locales
ENV SDLC_HOST=0.0.0.0 SDLC_PORT=5182 SDLC_DATA=/data HOME=/data/home NODE_ENV=production
VOLUME /data
EXPOSE 5182
USER node
# a volume from before, or a folder of the server's, has no home in it yet
CMD ["sh", "-c", "mkdir -p \"$HOME\" && exec node server/main.ts"]
