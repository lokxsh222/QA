#!/bin/bash

# Stop all sub-agents for PHTN.AI Framework

echo "🛑 Stopping all sub-agents..."

# Get script directory
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
cd "$SCRIPT_DIR"

# Stop Data Fetcher Agent
if [ -f logs/data_fetcher_agent.pid ]; then
    PID=$(cat logs/data_fetcher_agent.pid)
    if kill -0 $PID 2>/dev/null; then
        kill $PID
        echo "✅ Data Fetcher Agent stopped (PID: $PID)"
    else
        echo "⚠️  Data Fetcher Agent not running"
    fi
    rm logs/data_fetcher_agent.pid
else
    echo "⚠️  Data Fetcher Agent PID file not found"
fi

# Stop Data Validator Agent
if [ -f logs/data_validator_agent.pid ]; then
    PID=$(cat logs/data_validator_agent.pid)
    if kill -0 $PID 2>/dev/null; then
        kill $PID
        echo "✅ Data Validator Agent stopped (PID: $PID)"
    else
        echo "⚠️  Data Validator Agent not running"
    fi
    rm logs/data_validator_agent.pid
else
    echo "⚠️  Data Validator Agent PID file not found"
fi

# Stop Data Processor Agent
if [ -f logs/data_processor_agent.pid ]; then
    PID=$(cat logs/data_processor_agent.pid)
    if kill -0 $PID 2>/dev/null; then
        kill $PID
        echo "✅ Data Processor Agent stopped (PID: $PID)"
    else
        echo "⚠️  Data Processor Agent not running"
    fi
    rm logs/data_processor_agent.pid
else
    echo "⚠️  Data Processor Agent PID file not found"
fi

# Stop Human Approval Agent
if [ -f logs/human_approval_agent.pid ]; then
    PID=$(cat logs/human_approval_agent.pid)
    if kill -0 $PID 2>/dev/null; then
        kill $PID
        echo "✅ Human Approval Agent stopped (PID: $PID)"
    else
        echo "⚠️  Human Approval Agent not running"
    fi
    rm logs/human_approval_agent.pid
else
    echo "⚠️  Human Approval Agent PID file not found"
fi

echo ""
echo "✅ All sub-agents stopped"

