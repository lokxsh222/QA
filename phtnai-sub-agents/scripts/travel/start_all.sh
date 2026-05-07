#!/bin/bash

# Start all Travel sub-agents for PHTN.AI Framework
# Enterprise Travel Booking Agents (9 agents)

echo "🚀 Starting all Travel sub-agents..."

# Get script directory
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
SUBAGENTS_DIR="$SCRIPT_DIR/../../sub-agents/travel"
LOGS_DIR="$SCRIPT_DIR/../../logs/travel"

# Create logs directory
mkdir -p "$LOGS_DIR"

# Number of uvicorn workers for concurrent handling
WORKERS=${WORKERS:-2}

# Start Flight Search Agent (Port 6001)
echo "Starting Flight Search Agent on port 6001 (workers: $WORKERS)..."
cd "$SUBAGENTS_DIR/flight_search_agent"
nohup python3 -m uvicorn app:app --host 0.0.0.0 --port 6001 --workers $WORKERS > "$LOGS_DIR/flight_search_agent.log" 2>&1 &
echo $! > "$LOGS_DIR/flight_search_agent.pid"
echo "✅ Flight Search Agent started (PID: $(cat "$LOGS_DIR/flight_search_agent.pid"))"

# Start Hotel Search Agent (Port 6002)
echo "Starting Hotel Search Agent on port 6002 (workers: $WORKERS)..."
cd "$SUBAGENTS_DIR/hotel_search_agent"
nohup python3 -m uvicorn app:app --host 0.0.0.0 --port 6002 --workers $WORKERS > "$LOGS_DIR/hotel_search_agent.log" 2>&1 &
echo $! > "$LOGS_DIR/hotel_search_agent.pid"
echo "✅ Hotel Search Agent started (PID: $(cat "$LOGS_DIR/hotel_search_agent.pid"))"

# Start Car Rental Agent (Port 6003)
echo "Starting Car Rental Agent on port 6003 (workers: $WORKERS)..."
cd "$SUBAGENTS_DIR/car_rental_agent"
nohup python3 -m uvicorn app:app --host 0.0.0.0 --port 6003 --workers $WORKERS > "$LOGS_DIR/car_rental_agent.log" 2>&1 &
echo $! > "$LOGS_DIR/car_rental_agent.pid"
echo "✅ Car Rental Agent started (PID: $(cat "$LOGS_DIR/car_rental_agent.pid"))"

# Start Pricing Agent (Port 6004)
echo "Starting Pricing Agent on port 6004 (workers: $WORKERS)..."
cd "$SUBAGENTS_DIR/pricing_agent"
nohup python3 -m uvicorn app:app --host 0.0.0.0 --port 6004 --workers $WORKERS > "$LOGS_DIR/pricing_agent.log" 2>&1 &
echo $! > "$LOGS_DIR/pricing_agent.pid"
echo "✅ Pricing Agent started (PID: $(cat "$LOGS_DIR/pricing_agent.pid"))"

# Start Policy Validator Agent (Port 6005)
echo "Starting Policy Validator Agent on port 6005 (workers: $WORKERS)..."
cd "$SUBAGENTS_DIR/policy_validator_agent"
nohup python3 -m uvicorn app:app --host 0.0.0.0 --port 6005 --workers $WORKERS > "$LOGS_DIR/policy_validator_agent.log" 2>&1 &
echo $! > "$LOGS_DIR/policy_validator_agent.pid"
echo "✅ Policy Validator Agent started (PID: $(cat "$LOGS_DIR/policy_validator_agent.pid"))"

# Start Traveler Approval Agent (Port 6006) - HITL requires single worker
echo "Starting Traveler Approval Agent on port 6006 (workers: 1 - HITL requires single worker)..."
cd "$SUBAGENTS_DIR/traveler_approval_agent"
nohup python3 -m uvicorn app:app --host 0.0.0.0 --port 6006 --workers 1 > "$LOGS_DIR/traveler_approval_agent.log" 2>&1 &
echo $! > "$LOGS_DIR/traveler_approval_agent.pid"
echo "✅ Traveler Approval Agent started (PID: $(cat "$LOGS_DIR/traveler_approval_agent.pid"))"

# Start Payment Agent (Port 6007)
echo "Starting Payment Agent on port 6007 (workers: $WORKERS)..."
cd "$SUBAGENTS_DIR/payment_agent"
nohup python3 -m uvicorn app:app --host 0.0.0.0 --port 6007 --workers $WORKERS > "$LOGS_DIR/payment_agent.log" 2>&1 &
echo $! > "$LOGS_DIR/payment_agent.pid"
echo "✅ Payment Agent started (PID: $(cat "$LOGS_DIR/payment_agent.pid"))"

# Start Booking Confirmation Agent (Port 6008)
echo "Starting Booking Confirmation Agent on port 6008 (workers: $WORKERS)..."
cd "$SUBAGENTS_DIR/booking_confirmation_agent"
nohup python3 -m uvicorn app:app --host 0.0.0.0 --port 6008 --workers $WORKERS > "$LOGS_DIR/booking_confirmation_agent.log" 2>&1 &
echo $! > "$LOGS_DIR/booking_confirmation_agent.pid"
echo "✅ Booking Confirmation Agent started (PID: $(cat "$LOGS_DIR/booking_confirmation_agent.pid"))"

# Start Itinerary Agent (Port 6009)
echo "Starting Itinerary Agent on port 6009 (workers: $WORKERS)..."
cd "$SUBAGENTS_DIR/itinerary_agent"
nohup python3 -m uvicorn app:app --host 0.0.0.0 --port 6009 --workers $WORKERS > "$LOGS_DIR/itinerary_agent.log" 2>&1 &
echo $! > "$LOGS_DIR/itinerary_agent.pid"
echo "✅ Itinerary Agent started (PID: $(cat "$LOGS_DIR/itinerary_agent.pid"))"

echo ""
echo "✅ All Travel sub-agents started successfully!"
echo ""
echo "📊 Status:"
echo "  ✈️  Flight Search Agent:       http://localhost:6001"
echo "  🏨 Hotel Search Agent:        http://localhost:6002"
echo "  🚗 Car Rental Agent:          http://localhost:6003"
echo "  💰 Pricing Agent:             http://localhost:6004"
echo "  📋 Policy Validator Agent:    http://localhost:6005"
echo "  👤 Traveler Approval Agent:   http://localhost:6006 (HITL)"
echo "  💳 Payment Agent:             http://localhost:6007"
echo "  ✅ Booking Confirmation Agent: http://localhost:6008"
echo "  📄 Itinerary Agent:           http://localhost:6009"
echo ""
echo "📝 Logs: $LOGS_DIR"
echo "  - tail -f $LOGS_DIR/flight_search_agent.log"
echo "  - tail -f $LOGS_DIR/traveler_approval_agent.log"
echo ""
echo "🛑 To stop all agents: ./stop_all.sh"
echo "📊 To check status:    ./status.sh"

