#!/bin/bash
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

PYTHON="python3"
if [ -f "$SCRIPT_DIR/.venv/bin/python3" ]; then
  PYTHON="$SCRIPT_DIR/.venv/bin/python3"
fi

echo "=========================================="
echo "  S2J Enterprise Modernization Sub-Agents Status"
echo "=========================================="

AGENT_NAMES="smalltalk_analyzer_agent type_inference_agent code_transformation_agent framework_platform_agent test_conversion_agent validation_fix_agent ui_analyzer_agent react_generator_agent sql_analyzer_agent mongodb_migrator_agent"
AGENT_PORTS="8011 8012 8013 8014 8015 8016 8017 8018 8019 8020"

set -- $AGENT_PORTS
for agent in $AGENT_NAMES; do
  port=$1; shift
  config_path="$SCRIPT_DIR/$agent/.phtnai/PHTN-AGENT.json"

  agent_name=$($PYTHON -c "import json; print(json.load(open('$config_path'))['name'])" 2>/dev/null)
  printf "\n%-45s (port %s)\n" "${agent_name:-$agent}" "$port"
  printf "%-25s " "  Process:"

  pid=$(lsof -ti :$port 2>/dev/null)
  if [ -n "$pid" ]; then
    echo "RUNNING (PID: $pid)"
  else
    echo "STOPPED"
    continue
  fi

  printf "%-25s " "  Health:"
  health=$(curl -s -o /dev/null -w "%{http_code}" --connect-timeout 2 "http://localhost:$port/health" 2>/dev/null)
  if [ "$health" = "200" ]; then
    echo "HEALTHY"
  else
    echo "UNHEALTHY (HTTP $health)"
  fi
done

echo ""
