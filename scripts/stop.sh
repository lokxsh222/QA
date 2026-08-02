#!/bin/bash
###############################################################################
# PHTN.AI Agentic UI — Stop Script
###############################################################################

GREEN='\033[0;32m'
RED='\033[0;31m'
NC='\033[0m'

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
PID_FILE="$ROOT_DIR/.server.pid"

if [ ! -f "$PID_FILE" ]; then
  echo -e "${RED}⚠️  No PID file found — server may not be running.${NC}"
  exit 0
fi

PID=$(cat "$PID_FILE")
if ps -p "$PID" > /dev/null 2>&1; then
  echo "Stopping server (PID: $PID)..."
  kill -SIGTERM "$PID"
  sleep 2
  if ps -p "$PID" > /dev/null 2>&1; then
    kill -SIGKILL "$PID"
  fi
  echo -e "${GREEN}✅ Server stopped.${NC}"
else
  echo -e "${RED}⚠️  Process $PID not found — already stopped.${NC}"
fi

rm -f "$PID_FILE"
