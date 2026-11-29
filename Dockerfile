FROM node:24-bookworm AS build

WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.33.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY electron.vite.config.ts tsconfig.json models.json ./
COPY apps ./apps
COPY packages ./packages

RUN pnpm install --frozen-lockfile && node node_modules/electron/install.js && pnpm build

FROM node:24-bookworm

ENV DEBIAN_FRONTEND=noninteractive \
    OPEN_INTERVIEW_USER_DATA=/data/open-interview

RUN apt-get update && apt-get install -y --no-install-recommends \
      autoconf automake autotools-dev ca-certificates curl gcc git libasound2 \
      libatk-bridge2.0-0 libatk1.0-0 libatspi2.0-0 libcups2 libdbus-1-3 \
      libdrm2 libexpat1 libfontconfig1 libfreetype6 libgbm1 libgtk-3-0 \
      libnss3 libpipewire-0.3-0 libpipewire-0.3-dev libspa-0.2-dev \
      libx11-6 libx11-xcb1 libxcb-dri3-0 libxcomposite1 libxdamage1 libxext6 \
      libxfixes3 libxi6 libxkbcommon0 libxrandr2 libxrender1 libxshmfence1 \
      libxss1 libxtst6 libspa-0.2-modules libtool make openbox pipewire \
      pipewire-pulse pkg-config supervisor wireplumber xauth xorgxrdp \
      xrdp xserver-xorg-core && \
    rm -rf /var/lib/apt/lists/*

RUN git clone --depth 1 --branch devel \
      https://github.com/neutrinolabs/pipewire-module-xrdp.git /tmp/pipewire-module-xrdp && \
    cd /tmp/pipewire-module-xrdp && \
    ./bootstrap && ./configure && make -j2 && make install && \
    install -m 0755 instfiles/load_pw_modules.sh /usr/local/bin/load_pw_modules.sh && \
    install -D -m 0644 LICENSE /usr/share/doc/open-interview-docker/PIPEWIRE-XRDP-LICENSE && \
    rm -rf /tmp/pipewire-module-xrdp

RUN useradd --create-home --uid 1001 --shell /bin/bash interview && \
    usermod -aG ssl-cert interview && \
    install -d -o interview -g interview /data/open-interview /opt/open-interview

WORKDIR /opt/open-interview
COPY --from=build --chown=1001:1001 /app/node_modules ./node_modules
COPY --from=build --chown=1001:1001 /app/out ./out
COPY --from=build --chown=1000:1000 /app/package.json /app/models.json ./
COPY docker/entrypoint.sh /usr/local/bin/open-interview-entrypoint
COPY docker/session.sh /usr/local/bin/open-interview-session
COPY docker/supervisord.conf /etc/supervisor/conf.d/open-interview.conf

RUN chown root:root /opt/open-interview/node_modules/electron/dist/chrome-sandbox && \
    chmod 4755 /opt/open-interview/node_modules/electron/dist/chrome-sandbox && \
    test "$(stat -c '%u:%a' /opt/open-interview/node_modules/electron/dist/chrome-sandbox)" = "0:4755" && \
    chmod 0755 /usr/local/bin/open-interview-entrypoint /usr/local/bin/open-interview-session && \
    printf '#!/bin/sh\nexec /usr/local/bin/open-interview-session\n' > /home/interview/.xsession && \
    chown interview:interview /home/interview/.xsession && \
    chmod 0755 /home/interview/.xsession

EXPOSE 3389
ENTRYPOINT ["/usr/local/bin/open-interview-entrypoint"]
CMD ["supervisord", "-n", "-c", "/etc/supervisor/conf.d/open-interview.conf"]
