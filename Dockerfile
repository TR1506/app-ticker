FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080
COPY . .
RUN chown -R node:node /app
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://localhost:8080/healthz || exit 1
CMD ["node", "server.mjs"]
