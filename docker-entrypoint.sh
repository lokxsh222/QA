#!/bin/sh
set -e
CONFIG="/app/dist/public/api-runtime-config.json"
mkdir -p "$(dirname "$CONFIG")"
VAL=$(node -e "console.log(JSON.stringify((process.env.API_BASE_URL||'').trim()))")
printf '{"apiBaseUrl":%s}\n' "$VAL" > "$CONFIG"
exec "$@"
