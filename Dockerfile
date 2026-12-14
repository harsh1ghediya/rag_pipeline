# Frontend build
FROM node:22-slim AS client
WORKDIR /app/client
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

# Backend, which also serves the built frontend
FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY scripts/ scripts/
COPY src/ src/
COPY --from=client /app/client/dist client/dist
RUN install -d -o node -g node -m 700 /data/uploads
USER node
EXPOSE 3000
# Migrations only run when there are new ones.
CMD ["sh", "-c", "node scripts/migrate.js && exec node src/index.js"]
