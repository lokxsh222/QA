#!/usr/bin/env sh
# Verify public QA gateway serves the SPA, not stock nginx.
# Usage: ./scripts/verify-aks-live.sh [base-url]
# Example: ./scripts/verify-aks-live.sh https://az-qa-aks.phtn.ai
set -eu

BASE="${1:-https://az-qa-aks.phtn.ai}"
URL="${BASE%/}/qa-agent-frontend/frontend/"

body=$(curl -sfL "$URL")
case "$body" in
  *"Welcome to nginx"*)
    echo "FAIL ${URL}: stock nginx page (deployment stale or wrong image)" >&2
    exit 1
    ;;
esac
case "$body" in
  *"PHTN.ai QA"*|*'id="root"'*)
    echo "OK   ${URL} → SPA index.html"
    ;;
  *)
    echo "FAIL ${URL}: missing SPA markers (PHTN.ai QA or id=\"root\")" >&2
    exit 1
    ;;
esac

echo "Live AKS frontend check passed"
