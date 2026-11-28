#!/bin/sh
set -eu

ssl_dir=/pgssl
mkdir -p "$ssl_dir"

if [ ! -s "$ssl_dir/server.crt" ] || [ ! -s "$ssl_dir/server.key" ]; then
  echo "生成 PostgreSQL 自签 TLS 证书（仅容器内网使用）..."
  openssl req -x509 -nodes -newkey rsa:2048 -days 3650 \
    -subj "/CN=postgres" \
    -keyout "$ssl_dir/server.key" -out "$ssl_dir/server.crt" >/dev/null 2>&1
  chown postgres:postgres "$ssl_dir/server.key" "$ssl_dir/server.crt"
  chmod 600 "$ssl_dir/server.key"
  chmod 644 "$ssl_dir/server.crt"
fi

exec /usr/local/bin/docker-entrypoint.sh "$@"
