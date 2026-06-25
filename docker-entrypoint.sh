#!/bin/sh
set -e
CONFIG="${RUNTIME_CONFIG_PATH:-/usr/share/nginx/html/frontend/api-runtime-config.json}"
mkdir -p "$(dirname "$CONFIG")"
if command -v node >/dev/null 2>&1; then
  VAL=$(node -e "console.log(JSON.stringify((process.env.API_BASE_URL||'').trim()))")
  printf '{"apiBaseUrl":%s}\n' "$VAL" > "$CONFIG"
elif command -v jq >/dev/null 2>&1; then
  jq -n --arg url "${API_BASE_URL:-}" '{apiBaseUrl: $url}' > "$CONFIG"
else
  echo "docker-entrypoint: need node or jq to write runtime config" >&2
  exit 1
fi
exec "$@"
