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

# BFF reverse proxy: AKS gateway sends /api/* to the frontend service; forward to QA-Agent-Backend.
BFF_UPSTREAM_URL="${BFF_UPSTREAM_URL:-http://qa-agent-backend:8080}"
BFF_UPSTREAM_URL=$(printf '%s' "$BFF_UPSTREAM_URL" | sed 's|/*$||')

BFF_SCHEME=$(printf '%s' "$BFF_UPSTREAM_URL" | sed -n 's|^\([^:]*\)://.*|\1|p')
BFF_REST=$(printf '%s' "$BFF_UPSTREAM_URL" | sed 's|^[^:]*://||')
BFF_PROXY_HOST=$(printf '%s' "$BFF_REST" | sed 's|/.*||')

if [ -z "$BFF_SCHEME" ] || [ -z "$BFF_PROXY_HOST" ]; then
  echo "docker-entrypoint: invalid BFF_UPSTREAM_URL=$BFF_UPSTREAM_URL" >&2
  exit 1
fi

if [ "$BFF_SCHEME" = "https" ]; then
  BFF_PROXY_SSL_DIRECTIVES="    proxy_ssl_server_name on;"
else
  BFF_PROXY_SSL_DIRECTIVES=""
fi

# Must NOT live under conf.d/ — main nginx.conf includes conf.d/*.conf at http scope;
# these are location blocks and belong only inside the server block in default.conf.
BFF_PROXY_OUTPUT=/etc/nginx/snippets/bff-proxy-locations.conf
mkdir -p /etc/nginx/snippets
export BFF_UPSTREAM_URL BFF_PROXY_HOST BFF_PROXY_SSL_DIRECTIVES
envsubst '${BFF_UPSTREAM_URL} ${BFF_PROXY_HOST} ${BFF_PROXY_SSL_DIRECTIVES}' \
  < /etc/nginx/templates/bff-proxy.conf.template \
  > "$BFF_PROXY_OUTPUT"

nginx -t

exec "$@"
