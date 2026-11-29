#!/bin/sh
set -eu

printf 'interview:%s\n' "${RDP_PASSWORD:-openinterview}" | chpasswd
exec "$@"
