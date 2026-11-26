#!/bin/sh
set -eu

npm run db:migrate

if [ -n "${INITIAL_ADMIN_EMAIL:-}" ] || [ -n "${INITIAL_ADMIN_PASSWORD:-}" ]; then
  if [ -z "${INITIAL_ADMIN_EMAIL:-}" ] || [ -z "${INITIAL_ADMIN_PASSWORD:-}" ]; then
    echo "INITIAL_ADMIN_EMAIL 与 INITIAL_ADMIN_PASSWORD 必须同时配置" >&2
    exit 1
  fi
  npm run db:bootstrap-admin
fi

exec "$@"
