# Experimental Magarr Linux image. Library paths and Poppler are prepared; this
# image has not been published and is not a supported install path yet.
FROM node:24.22.3-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends poppler-utils ca-certificates rsync curl python3 libicu72 passwd util-linux \
  && useradd --system --home /data --no-create-home --shell /usr/sbin/nologin magarr \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/magarr
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN find scripts distribution -name '*.sh' -exec sed -i 's/\r$//' {} + \
  && bash scripts/fetch-published-arr-bridge.sh /opt/magarr-seed/runtime/arr-bridge \
  && bash scripts/install-linux-dotnet.sh --prefix /opt/magarr-seed \
  && rm -rf /opt/magarr/runtime

ENV MAGARR_PDFINFO=/usr/bin/pdfinfo
EXPOSE 8786
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS -o /dev/null "http://127.0.0.1:${MAGARR_PORT:-8786}/" || exit 1
ENTRYPOINT ["bash", "/opt/magarr/distribution/docker/docker-entrypoint.sh"]
