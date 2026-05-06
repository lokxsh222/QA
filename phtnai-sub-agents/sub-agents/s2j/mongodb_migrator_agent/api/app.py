"""
FastAPI Application for PHTN.AI Sub-Agent Framework

Main application factory and configuration.
Implements OTEL-compatible logging with X-PHTN-Agent-ID support.
Includes real-time execution monitoring dashboard.
"""

from typing import Optional, Dict, Any, List
from datetime import datetime
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, HTMLResponse, FileResponse
from fastapi.staticfiles import StaticFiles

from .routes import router
from .jsonrpc import router as jsonrpc_router
from .execution_stream import router as execution_stream_router
from .middleware import TracingMiddleware, ErrorHandlerMiddleware, AuthenticationMiddleware, CostGovernanceMiddleware
from .health import HealthChecker, HealthCheckConfig
from ..observability.otel_logging import get_logger

logger = get_logger(__name__)

health_checker: Optional[HealthChecker] = None

STATIC_DIR = Path(__file__).parent.parent / "static"


def generate_agent_card(app: FastAPI, request: Optional[Request] = None) -> Dict[str, Any]:
    """
    Generate agent card for .well-known/agent-card.json endpoint.
    
    This follows the A2A (Agent-to-Agent) protocol specification v1.0 for agent discovery.
    Reference: https://a2a-protocol.org/dev/specification/
    """
    config = getattr(app.state, 'config', None)
    
    base_url = "http://localhost:8000"
    if request:
        base_url = str(request.base_url).rstrip("/")
    
    if config is None:
        return {
            "name": app.title,
            "version": app.version,
            "description": "PHTN.AI Sub-Agent",
            "supportedInterfaces": [
                {
                    "url": f"{base_url}/api/v2",
                    "protocolBinding": "HTTP+JSON",
                    "protocolVersion": "1.0"
                }
            ],
            "capabilities": {
                "streaming": False,
                "pushNotifications": False
            },
            "defaultInputModes": ["text/plain"],
            "defaultOutputModes": ["text/plain"],
            "skills": []
        }
    
    skills_list = []
    for skill in (config.skills or []):
        skill_tags = skill.get("tags", [])
        if not skill_tags:
            skill_tags = [config.category.lower() if config.category else "general"]
        
        skills_list.append({
            "id": skill.get("skill_id"),
            "name": skill.get("name"),
            "description": skill.get("description") or f"Skill: {skill.get('name')}",
            "tags": skill_tags,
            "examples": skill.get("examples", []),
            "inputModes": skill.get("input_modes", ["text/plain"]),
            "outputModes": skill.get("output_modes", ["text/plain"])
        })
    
    for tool in (config.tools or []):
        tool_tags = ["tool", tool.type.lower() if tool.type else "builtin"]
        if config.category:
            tool_tags.append(config.category.lower().replace("_", "-"))
        
        skills_list.append({
            "id": tool.tool_id,
            "name": tool.name,
            "description": tool.description or f"Tool: {tool.name}",
            "tags": tool_tags,
            "examples": [],
            "inputModes": ["application/json"],
            "outputModes": ["application/json"]
        })
    
    if not skills_list:
        skills_list.append({
            "id": "default-skill",
            "name": "General Assistance",
            "description": config.description or "General agent assistance",
            "tags": ["general", "assistant"],
            "examples": ["How can you help me?"],
            "inputModes": ["text/plain"],
            "outputModes": ["text/plain"]
        })
    
    # Default supported input/output modes (aligned with PHTNAI_ORCHESTRATION_SCHEMA_v8)
    input_modes = [
        "text/plain",
        "application/json",
        "text/markdown",
        "text/html",
        "image/png",
        "image/jpeg",
        "image/gif",
        "image/webp",
        "audio/mpeg",
        "audio/wav",
        "video/mp4",
        "video/webm",
        "application/pdf",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/octet-stream",
        "text/event-stream",
    ]
    output_modes = [
        "text/plain",
        "application/json",
        "text/markdown",
        "text/html",
        "image/png",
        "application/pdf",
        "application/octet-stream",
        "text/event-stream",
    ]
    
    # Add content types from config if specified
    if config.prompt_config:
        if config.prompt_config.input_schema:
            schema_content_type = config.prompt_config.input_schema.get("contentType")
            schema_mime_type = config.prompt_config.input_schema.get("mimeType")
            if schema_mime_type and schema_mime_type not in input_modes:
                input_modes.append(schema_mime_type)
            
            # Check for multimodal support
            multimodal_config = config.prompt_config.input_schema.get("multimodal")
            if multimodal_config:
                if multimodal_config.get("image", {}).get("enabled"):
                    for fmt in multimodal_config.get("image", {}).get("formats", []):
                        mime = f"image/{fmt}"
                        if mime not in input_modes:
                            input_modes.append(mime)
                if multimodal_config.get("audio", {}).get("enabled"):
                    for fmt in multimodal_config.get("audio", {}).get("formats", []):
                        mime = f"audio/{fmt}"
                        if mime not in input_modes:
                            input_modes.append(mime)
                if multimodal_config.get("video", {}).get("enabled"):
                    for fmt in multimodal_config.get("video", {}).get("formats", []):
                        mime = f"video/{fmt}"
                        if mime not in input_modes:
                            input_modes.append(mime)
        
        if config.prompt_config.output_schema:
            schema_content_type = config.prompt_config.output_schema.get("contentType")
            schema_mime_type = config.prompt_config.output_schema.get("mimeType")
            if schema_mime_type and schema_mime_type not in output_modes:
                output_modes.append(schema_mime_type)
            
            # Check for artifacts support
            artifacts_config = config.prompt_config.output_schema.get("artifacts")
            if artifacts_config and artifacts_config.get("enabled"):
                for art_type in artifacts_config.get("types", []):
                    if isinstance(art_type, dict):
                        art_mime = art_type.get("mimeType")
                        if art_mime and art_mime not in output_modes:
                            output_modes.append(art_mime)
    
    input_modes = list(dict.fromkeys(input_modes))
    output_modes = list(dict.fromkeys(output_modes))
    
    security_schemes = {}
    security_requirements = []
    
    if config.security and config.security.authentication:
        methods = config.security.authentication.get("methods", [])
        for method in methods:
            if method == "api_key":
                security_schemes["apiKey"] = {
                    "type": "apiKey",
                    "in": "header",
                    "name": "X-API-Key"
                }
                security_requirements.append({"apiKey": []})
            elif method == "jwt":
                security_schemes["bearerAuth"] = {
                    "type": "http",
                    "scheme": "bearer",
                    "bearerFormat": "JWT"
                }
                security_requirements.append({"bearerAuth": []})
            elif method == "oauth2":
                security_schemes["oauth2"] = {
                    "type": "oauth2",
                    "flows": {
                        "clientCredentials": {
                            "tokenUrl": "/oauth/token",
                            "scopes": {}
                        }
                    }
                }
                security_requirements.append({"oauth2": []})
    
    agent_card = {
        "name": config.name,
        "description": config.description or f"PHTN.AI Agent: {config.name}",
        "version": config.version,
        "url": f"{base_url}/",
        
        "supportedInterfaces": [
            {
                "url": f"{base_url}/api/v2",
                "protocolBinding": "HTTP+JSON",
                "protocolVersion": "1.0"
            }
        ],
        
        "provider": {
            "organization": config.owner or "PHTN.AI",
            "url": "https://phtn.ai"
        },
        
        "capabilities": {
            "streaming": config.execution_config.enable_streaming if config.execution_config and hasattr(config.execution_config, 'enable_streaming') else False,
            "pushNotifications": False,
            "extendedAgentCard": False
        },
        
        "defaultInputModes": input_modes,
        "defaultOutputModes": output_modes,
        
        "skills": skills_list,
        
        "documentationUrl": f"{base_url}/docs",
        "iconUrl": None
    }
    
    if security_schemes:
        agent_card["securitySchemes"] = security_schemes
    if security_requirements:
        agent_card["securityRequirements"] = security_requirements
    
    # Build capabilities list from config
    capabilities_list = []
    if hasattr(config, 'capabilities') and config.capabilities:
        for cap in config.capabilities:
            try:
                cap_data = {
                    "id": getattr(cap, 'id', None),
                    "name": getattr(cap, 'name', None),
                    "description": getattr(cap, 'description', ''),
                    "category": getattr(cap, 'category', 'general'),
                    "inputTypes": getattr(cap, 'input_types', []),
                    "outputTypes": getattr(cap, 'output_types', [])
                }
                capabilities_list.append(cap_data)
            except Exception:
                pass
    
    agent_card["extensions"] = {
        "phtnai": {
            "agentId": config.agent_id,
            "tenant": config.tenant,
            "status": config.status.value if config.status else "unknown",
            "category": config.category,
            "tags": config.tags or [],
            "executionPattern": config.execution_config.pattern.value if config.execution_config else "SIMPLE",
            "capabilities": capabilities_list,
            "domain": {
                "industry": config.domain.industry if config.domain else None,
                "subDomain": config.domain.sub_domain if config.domain else None,
                "useCases": config.domain.use_cases if config.domain else []
            } if config.domain else None,
            "observability": {
                "tracingEnabled": config.observability_config.tracing.get("enabled", False) if config.observability_config and config.observability_config.tracing else False,
                "metricsEnabled": config.observability_config.metrics.get("enabled", False) if config.observability_config and config.observability_config.metrics else False,
                "xPhtnAgentIdEnabled": True
            } if config.observability_config else None,
            "a2aProtocol": {
                "enabled": config.a2a_protocol.enabled if config.a2a_protocol else False,
                "protocolVersion": config.a2a_protocol.protocol_version if config.a2a_protocol else "1.0"
            } if config.a2a_protocol else None,
            "healthCheck": {
                "endpoint": config.health_check.endpoint if config.health_check else "/health",
                "enabled": config.health_check.enabled if config.health_check else True
            },
            "riskLevel": config.risk_classification.level.value if config.risk_classification and config.risk_classification.level else "medium",
            "metadata": {
                "createdAt": config.metadata.created_at if config.metadata else datetime.utcnow().isoformat(),
                "updatedAt": config.metadata.updated_at if config.metadata else datetime.utcnow().isoformat(),
                "labels": config.metadata.labels if config.metadata else {}
            }
        }
    }
    
    return agent_card


def create_app(
    title: str = "PHTN.AI Sub-Agent API",
    version: str = "2.0.0",
    debug: bool = False,
    cors_origins: Optional[list] = None,
) -> FastAPI:
    """
    Create FastAPI application.
    
    Args:
        title: API title
        version: API version
        debug: Enable debug mode
        cors_origins: CORS allowed origins
        
    Returns:
        FastAPI application
    """
    app = FastAPI(
        title=title,
        version=version,
        description="Enterprise-grade Sub-Agent Framework API",
        debug=debug,
        docs_url="/docs",
        redoc_url="/redoc",
        openapi_url="/openapi.json",
    )
    
    if cors_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=cors_origins,
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
        )
    
    app.add_middleware(ErrorHandlerMiddleware)
    app.add_middleware(CostGovernanceMiddleware)
    app.add_middleware(AuthenticationMiddleware)
    app.add_middleware(TracingMiddleware)
    
    app.include_router(router, prefix="/api/v2")
    app.include_router(jsonrpc_router, prefix="/api/v2", tags=["jsonrpc"])
    app.include_router(execution_stream_router, prefix="/api/v2", tags=["execution"])
    
    global health_checker
    health_config = HealthCheckConfig(
        enabled=True,
        include_details=True,
        liveness_enabled=True,
        readiness_enabled=True,
        startup_enabled=True,
        check_llm=True,
        check_tools=True,
        check_memory=True,
        check_mcp=True,
    )
    health_checker = HealthChecker(config=health_config, version=version)
    app.state.health_checker = health_checker
    
    app.include_router(health_checker.create_router(), tags=["Health"])
    
    if STATIC_DIR.exists():
        app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")
    
    @app.on_event("startup")
    async def startup():
        logger.info(f"Starting {title} v{version}")
        if health_checker:
            health_checker.mark_startup_complete()
    
    @app.on_event("shutdown")
    async def shutdown():
        logger.info(f"Shutting down {title}")
    
    @app.get("/dashboard", response_class=HTMLResponse)
    async def dashboard():
        """
        Serve the Sub-Agent Execution Monitor dashboard.
        
        Provides real-time visualization of agent execution phases:
        - 75% left panel: Execution flow with Mermaid.js
        - 25% right panel: Chat interface
        """
        dashboard_path = STATIC_DIR / "dashboard.html"
        if dashboard_path.exists():
            return FileResponse(dashboard_path, media_type="text/html")
        return HTMLResponse(
            content="<h1>Dashboard not found</h1><p>Please ensure dashboard.html exists in the static folder.</p>",
            status_code=404
        )
    
    @app.get("/.well-known/agent-card.json")
    async def agent_card(request: Request):
        """
        Agent Card endpoint for A2A protocol discovery.
        
        Returns agent metadata, capabilities, skills, and tools
        in a standardized format for agent-to-agent communication.
        Compliant with A2A Protocol v1.0 specification.
        """
        return JSONResponse(
            content=generate_agent_card(app, request),
            media_type="application/json"
        )
    
    @app.get("/.well-known/agent.json")
    async def agent_json(request: Request):
        """Alias for agent-card.json for compatibility."""
        return JSONResponse(
            content=generate_agent_card(app, request),
            media_type="application/json"
        )
    
    return app
