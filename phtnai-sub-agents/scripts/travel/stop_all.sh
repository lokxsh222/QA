#!/bin/bash

# Stop all Travel sub-agents for PHTN.AI Framework

echo "🛑 Stopping all Travel sub-agents..."

# Get script directory
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
LOGS_DIR="$SCRIPT_DIR/../../logs/travel"

stop_agent() {
    local name=$1
    local pid_file="$LOGS_DIR/${name}.pid"
    
    if [ -f "$pid_file" ]; then
        PID=$(cat "$pid_file")
        if kill -0 $PID 2>/dev/null; then
            kill $PID
            echo "✅ $name stopped (PID: $PID)"
        else
            echo "⚠️  $name not running"
        fi
        rm -f "$pid_file"
    else
        echo "⚠️  $name PID file not found"
    fi
}

# Stop all travel agents
stop_agent "flight_search_agent"
stop_agent "hotel_search_agent"
stop_agent "car_rental_agent"
stop_agent "pricing_agent"
stop_agent "policy_validator_agent"
stop_agent "traveler_approval_agent"
stop_agent "payment_agent"
stop_agent "booking_confirmation_agent"
stop_agent "itinerary_agent"

echo ""
echo "✅ All Travel sub-agents stopped"

