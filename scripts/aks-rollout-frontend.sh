#!/usr/bin/env sh
# Roll qa-agent-frontend on AKS to a new image from ACR.
# Usage: ./scripts/aks-rollout-frontend.sh <namespace> <image:tag>
#
# Example:
#   ./scripts/aks-rollout-frontend.sh <namespace> phtnaiacrqa.azurecr.io/qa-agent-frontend:<commit-sha>
# Build from branch proxy_gateway_qa (QA ACR) or QA-Agent-Frontend; image tag = git commit SHA.
set -eu

NS="${1:?namespace required}"
IMAGE="${2:?image:tag required}"
DEPLOY="${QA_AGENT_FRONTEND_DEPLOY:-qa-agent-frontend}"

kubectl -n "$NS" set image "deployment/${DEPLOY}" "*=${IMAGE}"
kubectl -n "$NS" rollout status "deployment/${DEPLOY}" --timeout=300s

echo "Verifying in-pod routes..."
kubectl -n "$NS" exec "deploy/${DEPLOY}" -- sh -c \
  'grep -E "qa-agent-frontend|listen" /etc/nginx/conf.d/default.conf | head -20'

kubectl -n "$NS" exec "deploy/${DEPLOY}" -- \
  curl -sfI "http://127.0.0.1:8080/qa-agent-frontend" | head -5
kubectl -n "$NS" exec "deploy/${DEPLOY}" -- \
  curl -sfI "http://127.0.0.1:8080/qa-agent-frontend/frontend/" | head -5

echo "Verifying SPA index (not stock nginx)..."
kubectl -n "$NS" exec "deploy/${DEPLOY}" -- sh -c \
  'grep -q "/frontend/index.html" /etc/nginx/conf.d/default.conf && \
   grep -q "rewrite.*/frontend/" /etc/nginx/conf.d/default.conf && \
   body=$(curl -sf http://127.0.0.1:8080/qa-agent-frontend/frontend/) && \
   echo "$body" | grep -q "Welcome to nginx" && exit 1 || true; \
   echo "$body" | grep -Eq "PHTN.ai QA|id=\"root\""'

echo "Rollout complete: ${IMAGE}"
