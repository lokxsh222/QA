#!/bin/bash

# Start all sub-agents for PHTN.AI Framework
# Optimized for high-volume load testing with multiple workers

echo "🚀 Starting all sub-agents (with 4 workers each for load testing)..."

# Get script directory
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
cd "$SCRIPT_DIR"

# Create logs directory
mkdir -p logs

# Number of uvicorn workers for concurrent handling
WORKERS=${WORKERS:-4}

# Start Data Fetcher Agent (Port 5002)
echo "Starting Data Fetcher Agent on port 5002 (workers: $WORKERS)..."
cd sub-agents/data_fetcher_agent
nohup python3 -m uvicorn app:app --host 0.0.0.0 --port 5002 --workers $WORKERS > ../../logs/data_fetcher_agent.log 2>&1 &
echo $! > ../../logs/data_fetcher_agent.pid
echo "✅ Data Fetcher Agent started (PID: $(cat ../../logs/data_fetcher_agent.pid))"
cd ../..

# Start Data Validator Agent (Port 5003)
echo "Starting Data Validator Agent on port 5003 (workers: $WORKERS)..."
cd sub-agents/data_validator_agent
nohup python3 -m uvicorn app:app --host 0.0.0.0 --port 5003 --workers $WORKERS > ../../logs/data_validator_agent.log 2>&1 &
echo $! > ../../logs/data_validator_agent.pid
echo "✅ Data Validator Agent started (PID: $(cat ../../logs/data_validator_agent.pid))"
cd ../..

# Start Data Processor Agent (Port 5004)
echo "Starting Data Processor Agent on port 5004 (workers: $WORKERS)..."
cd sub-agents/data_processor_agent
nohup python3 -m uvicorn app:app --host 0.0.0.0 --port 5004 --workers $WORKERS > ../../logs/data_processor_agent.log 2>&1 &
echo $! > ../../logs/data_processor_agent.pid
echo "✅ Data Processor Agent started (PID: $(cat ../../logs/data_processor_agent.pid))"
cd ../..

# Start Human Approval Agent (Port 5005) - HITL
echo "Starting Human Approval Agent on port 5005 (workers: 1 - HITL requires single worker)..."
cd sub-agents/human_approval_agent
nohup python3 -m uvicorn app:app --host 0.0.0.0 --port 5005 --workers 1 > ../../logs/human_approval_agent.log 2>&1 &
echo $! > ../../logs/human_approval_agent.pid
echo "✅ Human Approval Agent started (PID: $(cat ../../logs/human_approval_agent.pid))"
cd ../..

echo ""
echo "✅ All sub-agents started successfully!"
echo ""
echo "📊 Status:"
echo "  - Data Fetcher Agent:    http://localhost:5002"
echo "  - Data Validator Agent:  http://localhost:5003"
echo "  - Data Processor Agent:  http://localhost:5004"
echo "  - Human Approval Agent:  http://localhost:5005 (HITL)"
echo ""
echo "📝 Logs:"
echo "  - tail -f logs/data_fetcher_agent.log"
echo "  - tail -f logs/data_validator_agent.log"
echo "  - tail -f logs/data_processor_agent.log"
echo "  - tail -f logs/human_approval_agent.log"
echo ""
echo "🛑 To stop all agents: ./stop_all.sh"

