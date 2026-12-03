FROM node:24-bookworm-slim
ENV NODE_ENV=production PORT=8080 BIND_ADDRESS=0.0.0.0 DATA_DIR=/data
WORKDIR /app
RUN mkdir -p /data && chown node:node /data && chmod 700 /data
COPY package.json ./
COPY server/ server/
COPY drizzle/ drizzle/
COPY lib/ lib/
COPY public/ public/
USER node
EXPOSE 8080
CMD ["node", "server/start.mjs"]
