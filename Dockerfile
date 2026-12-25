FROM node:26-alpine

ENV NODE_ENV=production
WORKDIR /app

COPY package.json server.js ./
COPY public ./public
RUN mkdir cache && chown node:node cache

USER node
EXPOSE 8081
VOLUME /app/cache

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT??8081)+'/').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

CMD ["node", "server.js"]
