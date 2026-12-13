# Local Magarr image. Build it from this repository with the compose file.
# It is not published to Docker Hub.
#
#   docker compose -f distribution/docker/docker-compose.yml up --build
#
# Build context is the repository root (.dockerignore applies).
FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl xz-utils python3 rsync tar \
    poppler-utils libicu74 passwd util-linux \
    && rm -rf /var/lib/apt/lists/*

# Same Node 24 build as distribution/linux/Dockerfile.install-smoke.
RUN curl -fsSL https://nodejs.org/dist/v24.22.3/node-v24.22.3-linux-x64.tar.xz \
    | tar -xJ -C /usr/local --strip-components=1

RUN useradd --system --home /data --no-create-home --shell /usr/sbin/nologin magarr

WORKDIR /opt/magarr
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

COPY . .
RUN find scripts distribution -type f \( -name '*.sh' -o -name postinst -o -name preuninst -o -name start-stop-status \) -exec sed -i 's/\r$//' {} + \
    && chmod +x scripts/*.sh distribution/docker/*.sh distribution/nas/qnap/*.sh \
         distribution/nas/synology/scripts/postinst \
         distribution/nas/synology/scripts/preuninst \
         distribution/nas/synology/scripts/start-stop-status \
    && mkdir -p /opt/magarr-seed/runtime \
    && if [ -f runtime/arr-bridge/ArrBridge.dll ]; then \
         mkdir -p /opt/magarr-seed/runtime/arr-bridge \
         && cp -a runtime/arr-bridge/. /opt/magarr-seed/runtime/arr-bridge/; \
       fi \
    && rm -rf runtime \
    && bash scripts/fetch-published-arr-bridge.sh /opt/magarr-seed/runtime/arr-bridge \
    && bash scripts/install-linux-dotnet.sh --prefix /opt/magarr-seed \
    && chmod -R a+rX /opt/magarr /opt/magarr-seed

ENV NODE_ENV=production
ENV MAGARR_PORT=8787
ENV MAGARR_PDFINFO=/usr/bin/pdfinfo
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD curl -fsS -o /dev/null "http://127.0.0.1:${MAGARR_PORT:-8787}/" || exit 1

ENTRYPOINT ["bash", "/opt/magarr/distribution/docker/docker-entrypoint.sh"]
