#!/usr/bin/env bash
# One-time setup: store Bitbucket API token in macOS Keychain for git pull/push.
# Run from Terminal.app: bash scripts/setup-bitbucket-git.sh

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
EMAIL="${BITBUCKET_EMAIL:-asundi.yaswanth@photon.com}"
REMOTE="https://bitbucket.org/photonint/phtnai-agentic-ai.git"
REPO_PATH="photonint/phtnai-agentic-ai.git"

echo "== Bitbucket Git setup =="
echo "Repo: $REPO_ROOT"
echo "Username for Git HTTPS: $EMAIL (your Atlassian email — NOT Bitbucket username)"
echo ""

git config --global credential.helper osxkeychain
git config --global credential.useHttpPath true

cd "$REPO_ROOT"
git remote set-url origin "$REMOTE"

export GIT_ASKPASS=""
export SSH_ASKPASS=""
export GIT_TERMINAL_PROMPT=0

echo "Clearing old bitbucket.org credentials from Keychain..."
printf 'protocol=https\nhost=bitbucket.org\npath=%s\n' "$REPO_PATH" | git credential-osxkeychain erase 2>/dev/null || true
printf 'protocol=https\nhost=bitbucket.org\n' | git credential-osxkeychain erase 2>/dev/null || true

echo ""
echo "Paste your Bitbucket API token (starts with ATATT..., input hidden):"
read -rs TOKEN
echo ""

if [[ -z "$TOKEN" ]]; then
  echo "Error: no token entered."
  exit 1
fi

echo "Testing token with Atlassian email..."
HTTP_CODE=$(curl -s -o /dev/null -w "%{http_code}" -u "$EMAIL:$TOKEN" \
  "https://api.bitbucket.org/2.0/repositories/photonint/phtnai-agentic-ai")

if [[ "$HTTP_CODE" != "200" ]]; then
  echo ""
  echo "Token test failed (HTTP $HTTP_CODE)."
  echo "Check:"
  echo "  1. Token has Bitbucket → Repositories → Read scope"
  echo "  2. You can open https://bitbucket.org/photonint/phtnai-agentic-ai in browser"
  echo "  3. Create a new token: https://id.atlassian.com/manage-profile/security/api-tokens"
  exit 1
fi

echo "Token OK. Saving to Keychain (email + token)..."
printf 'protocol=https\nhost=bitbucket.org\npath=%s\nusername=%s\npassword=%s\n' \
  "$REPO_PATH" "$EMAIL" "$TOKEN" | git credential-osxkeychain store

echo ""
echo "Running git pull..."
git pull

echo ""
echo "Done. Use this in Cursor terminal if needed:"
echo '  GIT_ASKPASS="" git pull'
