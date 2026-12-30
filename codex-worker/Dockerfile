FROM node:24-trixie-slim
WORKDIR /worker
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY *.mjs ./
RUN mkdir -p /var/lib/dossier-codex /run/dossier-codex && chown node:node /var/lib/dossier-codex /run/dossier-codex
USER node
ENV DOSSIER_CODEX_HOME=/var/lib/dossier-codex \
    DOSSIER_CODEX_SCRATCH=/run/dossier-codex \
    DOSSIER_CODEX_BIND=0.0.0.0
EXPOSE 4080
CMD ["node", "server.mjs"]
