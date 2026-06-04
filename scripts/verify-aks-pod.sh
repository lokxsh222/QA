#!/usr/bin/env sh
# In-cluster checks for qa-agent-frontend nginx + SPA (requires kubectl).
# Usage: ./scripts/verify-aks-pod.sh <namespace>
set -eu

NS="${1:?namespace required}"
DEPLOY="${QA_AGENT_FRONTEND_DEPLOY:-qa-agent-frontend}"

echo "=== deployment image ==="
kubectl -n "$NS" get "deploy/${DEPLOY}" -o jsonpath='{.spec.template.spec.containers[0].image}{"\n"}'

echo "=== try_files in nginx.conf ==="
kubectl -n "$NS" exec "deploy/${DEPLOY}" -- \
  grep try_files /etc/nginx/conf.d/default.conf

echo "=== index.html sizes (stock vs SPA) ==="
kubectl -n "$NS" exec "deploy/${DEPLOY}" -- sh -c \
  'wc -c /usr/share/nginx/html/index.html /usr/share/nginx/html/frontend/index.html 2>/dev/null || wc -c /usr/share/nginx/html/frontend/index.html'

echo "=== SPA body (first lines) ==="
kubectl -n "$NS" exec "deploy/${DEPLOY}" -- \
  curl -s http://127.0.0.1:8080/qa-agent-frontend/frontend/ | head -8

body=$(kubectl -n "$NS" exec "deploy/${DEPLOY}" -- \
  curl -sf http://127.0.0.1:8080/qa-agent-frontend/frontend/)
case "$body" in
  *"Welcome to nginx"*) echo "FAIL: stock nginx page" >&2; exit 1 ;;
esac
case "$body" in
  *"PHTN.ai QA"*|*'id="root"'*) echo "OK: SPA index.html in pod" ;;
  *) echo "FAIL: missing SPA markers" >&2; exit 1 ;;
esac
