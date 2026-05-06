#!/usr/bin/env python3
"""
Run PHTN.AI Sub-Agent Framework Server

Starts the sub-agent server using the local .phtnai/PHTN-AGENT.json configuration.
Port is configurable via AGENT_PORT environment variable.

Import strategy: This script's directory is a Python package (has __init__.py).
We add the PARENT directory to sys.path so that relative imports like
`from ..observability` inside api/ and core/ resolve correctly against the
package name (the folder name, e.g. intent_agent).
"""

import importlib
import os
import sys
from pathlib import Path

AGENT_DIR = Path(__file__).parent.resolve()
AGENT_PKG = AGENT_DIR.name
PARENT_DIR = str(AGENT_DIR.parent)

if PARENT_DIR not in sys.path:
    sys.path.insert(0, PARENT_DIR)

from shared.config_engine import ConfigEngine
_config_engine = ConfigEngine(config_path=AGENT_DIR / ".phtnai" / "PHTN-AGENT.json")

otel_mod = importlib.import_module(f"{AGENT_PKG}.observability.otel_logging")
configure_otel_logging = otel_mod.configure_otel_logging
get_logger = otel_mod.get_logger
set_trace_context = otel_mod.set_trace_context
PHtnAgentIdParts = otel_mod.PHtnAgentIdParts

configure_otel_logging(
    agent_name="phtnai-subagent",
    service_name="phtnai-subagent-framework",
    log_level="INFO",
    json_format=True
)
logger = get_logger("phtnai.subagent")


def main():
    """Main entry point."""
    import uvicorn

    api_mod = importlib.import_module(f"{AGENT_PKG}.api")
    create_app = api_mod.create_app

    config_loader_mod = importlib.import_module(f"{AGENT_PKG}.core.config_loader")
    ConfigLoader = config_loader_mod.ConfigLoader

    agent_mod = importlib.import_module(f"{AGENT_PKG}.core.agent")
    Agent = agent_mod.Agent

    port = int(os.environ.get("AGENT_PORT", "8000"))
    config_path = AGENT_DIR / ".phtnai" / "PHTN-AGENT.json"
    phtnai_dir = config_path.parent

    logger.info("=" * 60)
    logger.info("PHTN.AI Sub-Agent Framework Starting")
    logger.info("=" * 60)

    logger.info(f"Loading configuration from: {config_path}")
    loader = ConfigLoader(phtnai_dir=phtnai_dir)
    config = loader.load_agent_config(config_path)

    phtn_agent_id_parts = PHtnAgentIdParts.from_config(config)
    phtn_agent_id = phtn_agent_id_parts.to_header()

    set_trace_context(
        phtn_agent_id=phtn_agent_id,
        agent_id=config.agent_id,
        tenant_id=config.tenant or "",
        correlation_id="startup",
    )

    logger.info(f"Agent ID: {config.agent_id}")
    logger.info(f"Agent Name: {config.name}")
    logger.info(f"Version: {config.version}")
    logger.info(f"Tenant: {config.tenant or 'N/A'}")
    logger.info(f"Environment: {config.deployment_metadata.environment if config.deployment_metadata else 'development'}")
    logger.info(f"Execution Pattern: {config.execution_config.pattern.value if config.execution_config else 'SIMPLE'}")
    logger.info(f"Tools: {len(config.tools)}")
    logger.info(f"X-PHTN-Agent-ID: {phtn_agent_id}")

    agent = Agent(config=config)

    app = create_app(
        title=f"PHTN.AI Sub-Agent: {config.name}",
        version=config.version,
        debug=True
    )

    app.state.agent = agent
    app.state.config = config
    app.state.phtn_agent_id = phtn_agent_id

    @app.get("/agent/info")
    async def get_agent_info():
        """Get agent information."""
        logger.info("Agent info endpoint called")
        return {
            "agent_id": config.agent_id,
            "name": config.name,
            "version": config.version,
            "description": config.description,
            "execution_pattern": config.execution_config.pattern.value if config.execution_config else "SIMPLE",
            "status": config.status.value if config.status else "unknown",
            "tenant": config.tenant,
            "environment": config.deployment_metadata.environment if config.deployment_metadata else "development",
            "x_phtn_agent_id": phtn_agent_id,
            "tools": [
                {
                    "tool_id": t.tool_id,
                    "name": t.name,
                    "description": t.description,
                    "type": t.type
                }
                for t in config.tools
            ],
            "skills": config.skills if config.skills else [],
            "state": agent.state
        }

    @app.post("/agent/execute")
    async def execute_agent(request: dict):
        """Execute agent with input."""
        logger.info(f"Agent execute endpoint called with input: {request.get('input', '')[:100]}...")
        try:
            await agent.initialize()
            result = await agent.execute(request.get("input", ""))
            logger.info(f"Agent execution completed: success={result.success}")
            return {
                "success": result.success,
                "content": result.content,
                "metadata": result.metadata,
                "x_phtn_agent_id": phtn_agent_id
            }
        except Exception as e:
            logger.error(f"Execution error: {e}", exc_info=True)
            return {
                "success": False,
                "error": str(e),
                "x_phtn_agent_id": phtn_agent_id
            }

    # ── Legacy /rpc compatibility (super-agent calls this) ──────────
    from pydantic import BaseModel as _BM
    from typing import Optional as _Opt, Dict as _Dict, Any as _Any

    class _RPCReq(_BM):
        jsonrpc: str = "2.0"
        method: str
        params: _Opt[_Dict[str, _Any]] = None
        id: _Opt[_Any] = None
        class Config:
            extra = "allow"

    @app.post("/rpc")
    async def legacy_rpc(req: _RPCReq, raw_request: "Request" = None):
        """
        Legacy JSON-RPC endpoint compatible with the super-agent's
        _call_sub_agent() which sends agent.execute / health.check.
        """
        from fastapi import Request as _Req
        logger.info(f"RPC: method={req.method}, id={req.id}")

        if req.method == "health.check":
            caps = [c.name for c in config.capabilities] if config.capabilities else []
            return {
                "jsonrpc": "2.0", "id": req.id,
                "result": {
                    "status": "ok",
                    "name": config.name,
                    "version": config.version,
                    "capabilities": caps,
                }
            }

        if req.method == "a2a.describe":
            app_mod = importlib.import_module(f"{AGENT_PKG}.api.app")
            card = app_mod.generate_agent_card(app)
            return {"jsonrpc": "2.0", "id": req.id, "result": card}

        if req.method == "agent.execute":
            params = req.params or {}
            input_data = params.get("input", {})
            context = params.get("context", {})
            if "skill" in params and "skill" not in input_data:
                input_data["skill"] = params["skill"]
            try:
                result, new_context = await _config_engine.execute(input_data, context)
                return {
                    "jsonrpc": "2.0", "id": req.id,
                    "result": {"output": result, "context": new_context}
                }
            except Exception as e:
                logger.error(f"RPC execute error: {e}", exc_info=True)
                return {
                    "jsonrpc": "2.0", "id": req.id,
                    "error": {"code": -32603, "message": str(e)}
                }

        return {
            "jsonrpc": "2.0", "id": req.id,
            "error": {"code": -32601, "message": f"Method '{req.method}' not found"}
        }

    logger.info("=" * 60)
    logger.info(f"Starting server on http://localhost:{port}")
    logger.info("=" * 60)
    logger.info("Endpoints:")
    logger.info("  GET  /health                      - Health check")
    logger.info("  GET  /ready                       - Readiness check")
    logger.info("  GET  /agent/info                  - Agent information")
    logger.info("  POST /agent/execute               - Execute agent")
    logger.info("  GET  /.well-known/agent-card.json - A2A Agent Card")
    logger.info("  POST /                            - JSON-RPC 2.0 endpoint")
    logger.info("  GET  /docs                        - API documentation (Swagger)")
    logger.info("=" * 60)

    uvicorn.run(app, host="0.0.0.0", port=port, log_level="warning")


if __name__ == "__main__":
    main()
