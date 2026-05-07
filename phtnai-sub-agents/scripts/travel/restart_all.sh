#!/bin/bash

# Restart all Travel sub-agents for PHTN.AI Framework

echo "🔄 Restarting all Travel sub-agents..."
echo ""

# Get script directory
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"

# Stop all agents
"$SCRIPT_DIR/stop_all.sh"

echo ""
echo "⏳ Waiting 2 seconds before starting..."
sleep 2
echo ""

# Start all agents
"$SCRIPT_DIR/start_all.sh"

