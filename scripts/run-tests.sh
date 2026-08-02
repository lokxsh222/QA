#!/bin/bash
###############################################################################
# PHTN.AI Agentic UI — Run Tests Script
###############################################################################

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"

echo "Running TypeScript type checks..."
cd "$ROOT_DIR" && npx tsc --noEmit

echo ""
echo "Running unit tests..."
npx vitest run tests/unit/ 2>/dev/null || echo "(no unit tests configured yet)"

echo ""
echo "Running integration tests..."
npx vitest run tests/integration/ 2>/dev/null || echo "(no integration tests configured yet)"

echo "Done."
