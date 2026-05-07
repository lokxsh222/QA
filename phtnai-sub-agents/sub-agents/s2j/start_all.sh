#!/bin/bash
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOG_DIR="$SCRIPT_DIR/logs"
mkdir -p "$LOG_DIR"

ENV_FILE="$SCRIPT_DIR/../../../.env"
if [ -f "$ENV_FILE" ]; then
  set -a; source "$ENV_FILE"; set +a
  echo "  Loaded .env from $ENV_FILE"
fi

PYTHON="python3.11"
if [ -f "$SCRIPT_DIR/.venv/bin/python3" ]; then
  PYTHON="$SCRIPT_DIR/.venv/bin/python3"
elif ! command -v python3.11 &>/dev/null; then
  PYTHON="python3"
fi

echo "=========================================="
echo "  S2J Enterprise Modernization Sub-Agents Launcher"
echo "=========================================="
echo "  Python: $PYTHON"
echo "=========================================="

AGENT_NAMES="smalltalk_analyzer_agent type_inference_agent code_transformation_agent framework_platform_agent test_conversion_agent validation_fix_agent ui_analyzer_agent react_generator_agent sql_analyzer_agent mongodb_migrator_agent"
AGENT_PORTS="8011 8012 8013 8014 8015 8016 8017 8018 8019 8020"

set -- $AGENT_PORTS
for agent in $AGENT_NAMES; do
  port=$1; shift
  agent_dir="$SCRIPT_DIR/$agent"
  config_path="$agent_dir/.phtnai/PHTN-AGENT.json"
  log_file="$LOG_DIR/${agent}.log"

  if [ ! -f "$config_path" ]; then
    echo "ERROR: Config not found: $config_path"
    continue
  fi

  if [ ! -f "$agent_dir/run_agent.py" ]; then
    echo "ERROR: run_agent.py not found in $agent_dir"
    continue
  fi

  existing_pid=$(lsof -ti :$port 2>/dev/null)
  if [ -n "$existing_pid" ]; then
    echo "[$agent] Already running on port $port (PID: $existing_pid)"
    continue
  fi

  agent_name=$($PYTHON -c "import json; print(json.load(open('$config_path'))['name'])" 2>/dev/null)
  echo "[$agent] Starting ${agent_name:-$agent} on port $port..."

  cd "$agent_dir"
  AGENT_PORT="$port" $PYTHON run_agent.py > "$log_file" 2>&1 &
  cd "$SCRIPT_DIR"

  echo "[$agent] PID: $! — Log: $log_file"
  sleep 2
done

echo ""
echo "All agents started. Run ./status.sh to verify."
