FROM node:22-alpine AS build

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY scripts ./scripts
COPY data ./data
COPY public ./public
RUN npm run build


FROM node:22-alpine AS runtime

ENV NODE_ENV=production \
    PORT=4173 \
    STATIC_ROOT=/app/dist \
    npm_config_cache=/tmp/.npm \
    npm_config_update_notifier=false

WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/package.json /app/package-lock.json ./
COPY --chown=node:node server ./server
COPY --chown=node:node scripts ./scripts
COPY --chown=node:node data ./data
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node docker/entrypoint.sh /usr/local/bin/xinsizhijiao-entrypoint
RUN sed -i 's/\r$//' /usr/local/bin/xinsizhijiao-entrypoint \
    && chmod 0755 /usr/local/bin/xinsizhijiao-entrypoint \
    && mkdir -p data/media data/uploads data/knowledge \
    && chown -R node:node data

USER node
EXPOSE 4173
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["xinsizhijiao-entrypoint"]
CMD ["npm", "start"]
