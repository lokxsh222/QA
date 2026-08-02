#!/bin/bash
###############################################################################
# PHTN.AI Agentic UI — Start Script
###############################################################################

GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
PID_FILE="$ROOT_DIR/.server.pid"
LOG_DIR="$ROOT_DIR/logs"
PORT="${PORT:-8080}"

mkdir -p "$LOG_DIR"

echo -e "${BLUE}╔══════════════════════════════════════════════════════════════╗${NC}"
echo -e "${BLUE}║          🚀  Starting PHTN.AI Agentic UI Server  🚀           ║${NC}"
echo -e "${BLUE}╚══════════════════════════════════════════════════════════════╝${NC}"
echo ""

# Check if already running
if [ -f "$PID_FILE" ]; then
  PID=$(cat "$PID_FILE")
  if ps -p "$PID" > /dev/null 2>&1; then
    echo -e "${YELLOW}⚠️  Server already running (PID: $PID). Use ./scripts/stop.sh first.${NC}"
    exit 1
  else
    rm -f "$PID_FILE"
  fi
fi

# Check port availability
if lsof -Pi :$PORT -sTCP:LISTEN -t >/dev/null 2>&1; then
  echo -e "${RED}❌ Port $PORT is already in use${NC}"
  exit 1
fi

# Check schema
if [ ! -f "$ROOT_DIR/.phtnai/PHTN-SCHEMA.json" ]; then
  echo -e "${RED}❌ PHTN-SCHEMA.json not found at .phtnai/PHTN-SCHEMA.json${NC}"
  exit 1
fi

echo -e "${GREEN}✅ Pre-flight checks passed${NC}"
echo ""

cd "$ROOT_DIR" || exit 1

# Activate virtual env if present (for Python sub-agents)
if [ -f "$ROOT_DIR/.venv/bin/activate" ]; then
  echo -e "${BLUE}→ Activating Python virtual environment...${NC}"
  source "$ROOT_DIR/.venv/bin/activate"
fi

echo -e "${BLUE}→ Starting Node.js server (port $PORT)...${NC}"
NODE_ENV=production npx tsx src/app.ts >> "$LOG_DIR/server.log" 2>&1 &
echo $! > "$PID_FILE"

echo -e "${GREEN}✅ Server started (PID: $(cat $PID_FILE))${NC}"
echo -e "${GREEN}   Dashboard: http://localhost:$PORT${NC}"
echo -e "${GREEN}   Logs:      $LOG_DIR/server.log${NC}"
