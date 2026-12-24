FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --workspace=server --include-workspace-root=false --omit=dev
COPY server/src server/src
WORKDIR /app/server
USER node
EXPOSE 4000
CMD ["node", "src/index.js"]
