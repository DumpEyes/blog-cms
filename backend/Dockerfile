FROM node:24-bookworm-slim

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY src ./src

RUN mkdir -p uploads && chown node:node uploads
USER node

EXPOSE 5000

CMD ["node", "src/server.js"]
