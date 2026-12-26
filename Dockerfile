FROM node:24-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev && mkdir -p /data
ENV NODE_ENV=production PORT=3000 DB_PATH=/data/mirro.db
EXPOSE 3000
CMD ["node", "server.js"]
