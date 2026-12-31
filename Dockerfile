FROM node:22-alpine
WORKDIR /app
COPY package.json server.js ./
COPY lib ./lib
COPY public ./public
RUN mkdir -p /app/data && chown node /app/data
ENV NODE_ENV=production DATA_DIR=/app/data TRUST_PROXY=1
USER node
EXPOSE 3000
CMD ["node", "server.js"]
