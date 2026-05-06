"""
PHTN.AI Sub-Agent Framework

Enterprise-grade framework for building and deploying AI sub-agents.

Features:
- Schema-driven agent configuration (PHTN-AGENT-SCHEMA_v2.json)
- Multiple execution patterns (Simple, ReAct, CoT, Tool-Use, RAG, Plan-Execute)
- Multi-provider LLM support with intelligent routing
- Comprehensive guardrails and security
- Full observability with OpenTelemetry
- A2A (Agent-to-Agent) protocol support
- MCP (Model Context Protocol) compatibility
"""

from .core import Agent, ConfigLoader, SchemaValidator
from .api import create_app

__version__ = "2.0.0"
__all__ = ["Agent", "ConfigLoader", "SchemaValidator", "create_app"]
