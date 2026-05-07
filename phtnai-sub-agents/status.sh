#!/bin/bash

# Check status of all sub-agents

echo "📊 Sub-Agents Status"
echo "===================="
echo ""

# Get script directory
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
cd "$SCRIPT_DIR"

check_agent() {
    local name=$1
    local port=$2
    local pid_file=$3
    
    echo "🔍 $name (Port $port):"
    
    # Check PID file
    if [ -f "$pid_file" ]; then
        PID=$(cat "$pid_file")
        if kill -0 $PID 2>/dev/null; then
            echo "   Status: ✅ Running (PID: $PID)"
            
            # Check HTTP endpoint
            if curl -s http://localhost:$port/health > /dev/null 2>&1; then
                echo "   Health: ✅ Healthy"
                echo "   URL:    http://localhost:$port"
            else
                echo "   Health: ⚠️  Not responding"
            fi
        else
            echo "   Status: ❌ Not running (stale PID)"
        fi
    else
        echo "   Status: ❌ Not running (no PID file)"
    fi
    echo ""
}

# Check each agent
check_agent "Data Fetcher Agent" 5002 "logs/data_fetcher_agent.pid"
check_agent "Data Validator Agent" 5003 "logs/data_validator_agent.pid"
check_agent "Data Processor Agent" 5004 "logs/data_processor_agent.pid"

echo "===================="
echo "💡 Commands:"
echo "   Start all:  ./start_all.sh"
echo "   Stop all:   ./stop_all.sh"
echo "   Restart:    ./stop_all.sh && ./start_all.sh"

