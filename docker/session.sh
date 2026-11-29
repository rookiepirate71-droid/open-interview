#!/bin/sh
set -eu

export XDG_RUNTIME_DIR="/tmp/runtime-interview"
mkdir -p "$XDG_RUNTIME_DIR"
chmod 0700 "$XDG_RUNTIME_DIR"

exec dbus-run-session -- sh -c '
  pipewire &
  wireplumber &
  pipewire-pulse &
  openbox-session &
  sleep 2
  load_pw_modules.sh
  exec /opt/open-interview/node_modules/electron/dist/electron \
    /opt/open-interview/out/main/index.js --disable-gpu
' >> /data/open-interview/docker-app.log 2>&1
