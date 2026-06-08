#!/usr/bin/env sh
# Smoke-test nginx ingress routes inside a built qa-agent-frontend image.
# Fails if only /qa-agent-frontend/health exists without SPA redirect locations.
set -eu

IMAGE="${1:?Usage: $0 <docker-image>}"
CID="qa-fe-verify-$$"
trap 'docker rm -f "$CID" >/dev/null 2>&1 || true' EXIT

docker run -d --name "$CID" -p 18080:8080 "$IMAGE" >/dev/null
sleep 2

check() {
  path="$1"
  expect="$2"
  code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:18080${path}")
  if [ "$code" != "$expect" ]; then
    echo "FAIL ${path}: expected HTTP ${expect}, got ${code}" >&2
    docker logs "$CID" 2>&1 | tail -20 >&2 || true
    exit 1
  fi
  echo "OK   ${path} → ${code}"
}

check /qa-agent-frontend/health 200
check /qa-agent-frontend 302
check /qa-agent-frontend/frontend/ 200

spa_body=$(curl -s "http://127.0.0.1:18080/qa-agent-frontend/frontend/")
case "$spa_body" in
  *"Welcome to nginx"*)
    echo "FAIL /qa-agent-frontend/frontend/: body is stock nginx page, not SPA" >&2
    exit 1
    ;;
esac
case "$spa_body" in
  *"PHTN.ai QA"*|*'id="root"'*)
    echo "OK   /qa-agent-frontend/frontend/ → SPA index.html"
    ;;
  *)
    echo "FAIL /qa-agent-frontend/frontend/: missing SPA markers (PHTN.ai QA or id=\"root\")" >&2
    exit 1
    ;;
esac

docker exec "$CID" sh -c \
  'grep -q "location = /qa-agent-frontend" /etc/nginx/conf.d/default.conf && \
   grep -q "location /qa-agent-frontend/frontend/" /etc/nginx/conf.d/default.conf && \
   test -f /etc/nginx/snippets/bff-proxy-locations.conf && \
   grep -q "location /api/" /etc/nginx/snippets/bff-proxy-locations.conf' \
  || { echo "FAIL: nginx missing AKS SPA or BFF /api/ proxy blocks" >&2; exit 1; }

echo "All nginx AKS route checks passed for ${IMAGE}"
