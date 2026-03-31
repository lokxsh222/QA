#!/bin/bash

# Check status of all Travel sub-agents

echo "📊 Travel Sub-Agents Status"
echo "============================"
echo ""

# Get script directory
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
LOGS_DIR="$SCRIPT_DIR/../../logs/travel"

check_agent() {
    local name=$1
    local port=$2
    local display_name=$3
    local pid_file="$LOGS_DIR/${name}.pid"
    
    echo "🔍 $display_name (Port $port):"
    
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

# Check each travel agent
check_agent "flight_search_agent" 6001 "✈️  Flight Search Agent"
check_agent "hotel_search_agent" 6002 "🏨 Hotel Search Agent"
check_agent "car_rental_agent" 6003 "🚗 Car Rental Agent"
check_agent "pricing_agent" 6004 "💰 Pricing Agent"
check_agent "policy_validator_agent" 6005 "📋 Policy Validator Agent"
check_agent "traveler_approval_agent" 6006 "👤 Traveler Approval Agent (HITL)"
check_agent "payment_agent" 6007 "💳 Payment Agent"
check_agent "booking_confirmation_agent" 6008 "✅ Booking Confirmation Agent"
check_agent "itinerary_agent" 6009 "📄 Itinerary Agent"

echo "============================"
echo "💡 Commands:"
echo "   Start all:  ./start_all.sh"
echo "   Stop all:   ./stop_all.sh"
echo "   Restart:    ./restart_all.sh"

