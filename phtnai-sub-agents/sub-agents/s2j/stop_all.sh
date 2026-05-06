#!/bin/bash
echo "=========================================="
echo "  Stopping S2J Enterprise Modernization Sub-Agents"
echo "=========================================="

for port in 8011 8012 8013 8014 8015 8016 8017 8018 8019 8020; do
  pids=$(lsof -ti :$port 2>/dev/null)
  if [ -n "$pids" ]; then
    agent_name="unknown"
    case $port in
      8011) agent_name="smalltalk_analyzer_agent" ;;
      8012) agent_name="type_inference_agent" ;;
      8013) agent_name="code_transformation_agent" ;;
      8014) agent_name="framework_platform_agent" ;;
      8015) agent_name="test_conversion_agent" ;;
      8016) agent_name="validation_fix_agent" ;;
      8017) agent_name="ui_analyzer_agent" ;;
      8018) agent_name="react_generator_agent" ;;
      8019) agent_name="sql_analyzer_agent" ;;
      8020) agent_name="mongodb_migrator_agent" ;;
    esac
    echo "[$agent_name] Stopping PID(s): $pids on port $port"
    echo "$pids" | xargs kill -SIGTERM 2>/dev/null
    sleep 1
    remaining=$(lsof -ti :$port 2>/dev/null)
    if [ -n "$remaining" ]; then
      echo "[$agent_name] Force killing: $remaining"
      echo "$remaining" | xargs kill -9 2>/dev/null
    fi
  else
    echo "[port $port] No process running"
  fi
done

echo ""
echo "All agents stopped."
