# Experimental Magarr Linux image. Library paths and Poppler are prepared; this
# image has not been published and is not a supported install path yet.
FROM node:24.22.3-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends poppler-utils ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .

ENV MAGARR_PDFINFO=/usr/bin/pdfinfo
EXPOSE 8787
CMD ["node", "scripts/start-server.mjs"]
