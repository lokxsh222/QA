#!/bin/bash
###############################################################################
# PHTN.AI Agentic UI — Status Script
###############################################################################

GREEN='\033[0;32m'
RED='\033[0;31m'
NC='\033[0m'

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
PID_FILE="$ROOT_DIR/.server.pid"
PORT="${PORT:-8080}"

if [ -f "$PID_FILE" ]; then
  PID=$(cat "$PID_FILE")
  if ps -p "$PID" > /dev/null 2>&1; then
    echo -e "${GREEN}✅ Server running (PID: $PID, Port: $PORT)${NC}"
    echo -e "   Dashboard: http://localhost:$PORT"
  else
    echo -e "${RED}❌ PID file found but process $PID is not running (stale PID).${NC}"
  fi
else
  echo -e "${RED}❌ Server is not running (no PID file).${NC}"
fi
