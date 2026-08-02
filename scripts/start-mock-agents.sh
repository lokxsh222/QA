#!/bin/bash
# Start all 6 mock agents for local development (when Python agents are unavailable)

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"

declare -A AGENTS=(
  ["structuring"]=5001
  ["prd_quality"]=5002
  ["prd_export"]=5003
  ["decomposition"]=5004
  ["story_generator"]=5005
  ["jira_sync"]=5009
)

echo "Starting mock agents..."
for name in "${!AGENTS[@]}"; do
  port="${AGENTS[$name]}"
  npx tsx "$ROOT_DIR/mock-agents/mock_agent.ts" "$port" "$name" &
  echo "  Started $name on port $port (PID: $!)"
done
echo "All mock agents started."
