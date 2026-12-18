# Node 22 on Alpine supports amd64 and arm64 (Raspberry Pi with a 64-bit OS).
FROM node:22-alpine

WORKDIR /app

# No dependencies: only the source is needed.
COPY package.json ./
COPY src ./src

ENV NODE_ENV=production
USER node

CMD ["node", "src/index.mjs"]
