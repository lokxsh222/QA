from fastapi import FastAPI, Request, UploadFile, File, Form
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse, JSONResponse, RedirectResponse
from pydantic import BaseModel
from sse_starlette.sse import EventSourceResponse
from typing import Optional, Union, Dict, Any, List
from openai import OpenAI
from jinja2 import Environment, FileSystemLoader
import yaml
import asyncio
import httpx
import json
import logging
import os
import traceback
import uuid
from datetime import datetime
from pathlib import Path
from contextlib import asynccontextmanager
from urllib.parse import urljoin
# Load environment variables
from dotenv import load_dotenv
load_dotenv()


def _normalize_payment_subpath() -> str:
    """Public URL prefix when the payment super-agent is mounted under a gateway path."""
    raw = os.environ.get("SUB_PATH", "/sub-travel-payment").strip()
    if not raw or raw == "/":
        return "/sub-travel-payment"
    if not raw.startswith("/"):
        raw = "/" + raw
    out = raw.rstrip("/")
    return out if out else "/sub-travel-payment"


SUB_PATH = _normalize_payment_subpath()

# Import configuration with schema support
from config import (
    SUPER_AGENT_NAME, SERVICE_PORT, SUB_AGENTS, NOTIFICATION_AGENT,
    LOG_LEVEL, TRACING_ENABLED, TRACING_SAMPLING_RATE, OTEL_SERVICE_NAME,
    RETRY_ENABLED, RETRY_MAX_RETRIES, HANDOFF_TYPE, HANDOFF_DATA_FLOW,
    HEALTH_CHECK_POLLING_ENABLED, HEALTH_CHECK_POLLING_INTERVAL,
    get_config_summary
)

# Import observability module
from core.observability import (
    initialize_observability, get_metrics_collector,
    ObservabilityConfig, MetricsCollector
)

# Import high-volume concurrency module
from core.concurrency import (
    HighVolumeRequestHandler,
    ConcurrencyConfig,
    ConcurrencyManager,
    ConnectionPoolManager,
    init_high_volume_handler
)

# Import correlation ID module for distributed tracing
from core.correlation import (
    CorrelationIdMiddleware,
    CorrelationIdFilter,
    get_correlation_id,
    set_correlation_id,
    get_or_create_correlation_id,
    get_correlation_headers,
    inject_correlation_headers,
    CORRELATION_ID_HEADER
)

# Import PHTN Agent ID module for enterprise tracing (v8 - 18 parts with AGENT-TYPE)
from core.phtn_agent_id import (
    PhtnAgentIdFilter,
    init_phtn_agent_id,
    get_phtn_builder,
    build_super_agent_phtn_id,
    build_sub_agent_phtn_id,
    get_app_name,
    set_app_name,
    PHTN_AGENT_ID_HEADER,
    PHTN_APP_NAME_HEADER
)

# Import state store for HITL workflow checkpoints
from core.state_store import (
    initialize_state_store,
    get_state_store,
    create_hitl_checkpoint,
    approve_checkpoint,
    CheckpointStatus,
    WorkflowCheckpoint
)

# Configure logging based on schema settings with correlation ID and PHTN Agent ID support
# Safely convert LOG_LEVEL string to logging constant
def get_log_level(level_str):
    """Convert log level string to logging constant."""
    if isinstance(level_str, int):
        return level_str
    level_str = str(level_str).upper()
    # Map common log levels
    level_map = {
        "DEBUG": logging.DEBUG,
        "INFO": logging.INFO,
        "WARNING": logging.WARNING,
        "ERROR": logging.ERROR,
        "CRITICAL": logging.CRITICAL,
    }
    return level_map.get(level_str, logging.INFO)

logging.basicConfig(
    level=get_log_level(LOG_LEVEL),
    format='{"timestamp": "%(asctime)s", "level": "%(levelname)s", "logger": "%(name)s", "phtn_agent_id": "%(phtn_agent_id)s", "app_name": "%(app_name)s", "correlation_id": "%(correlation_id)s", "message": "%(message)s"}',
    datefmt='%Y-%m-%dT%H:%M:%S'
)

# Add file handler for local logs
logs_dir = Path("logs")
logs_dir.mkdir(exist_ok=True)
file_handler = logging.FileHandler(logs_dir / "super-agent.log")
file_handler.setLevel(get_log_level(LOG_LEVEL))
file_handler.setFormatter(logging.Formatter(
    '{"timestamp": "%(asctime)s", "level": "%(levelname)s", "logger": "%(name)s", "phtn_agent_id": "%(phtn_agent_id)s", "app_name": "%(app_name)s", "correlation_id": "%(correlation_id)s", "message": "%(message)s"}',
    datefmt='%Y-%m-%dT%H:%M:%S'
))
logging.getLogger().addHandler(file_handler)


class SocketIOLogFilter(logging.Filter):
    """
    Filter to suppress Socket.IO polling 404 logs.
    
    These are caused by clients trying to connect via Socket.IO when the server
    doesn't have a Socket.IO endpoint. They just clutter the logs.
    """
    
    def filter(self, record: logging.LogRecord) -> bool:
        # Suppress Socket.IO polling requests that return 404
        if hasattr(record, 'msg') and isinstance(record.msg, str):
            if 'socket.io' in record.msg.lower() and '404' in record.msg:
                return False
        return True


# Add correlation ID and PHTN Agent ID filters to root logger
root_logger = logging.getLogger()
correlation_filter = CorrelationIdFilter()
phtn_agent_id_filter = PhtnAgentIdFilter()
socketio_filter = SocketIOLogFilter()
for handler in root_logger.handlers:
    handler.addFilter(correlation_filter)
    handler.addFilter(phtn_agent_id_filter)
    handler.addFilter(socketio_filter)

# Also add to uvicorn access logger to suppress Socket.IO 404s
uvicorn_access_logger = logging.getLogger("uvicorn.access")
uvicorn_access_logger.addFilter(socketio_filter)

# Setup logger for app.py early so we can use it in Azure initialization
logger = logging.getLogger(__name__)

# Initialize OpenAI client for natural language to JSON conversion
openai_client = None
try:
    openai_api_key = os.getenv("OPENAI_API_KEY")
    if openai_api_key:
        # SSL verification disabled for development (hardcoded)
        # TODO: For production, install proper SSL certificates and remove this workaround
        import httpx
        http_client = httpx.Client(verify=False)
        openai_client = OpenAI(api_key=openai_api_key, http_client=http_client)
        logger.warning("⚠️  OpenAI client initialized with SSL verification DISABLED (hardcoded - not recommended for production)")
    else:
        logger.warning("⚠️  OPENAI_API_KEY not set - /prompt endpoint will not be available")
except Exception as e:
    logger.error(f"❌ Failed to initialize OpenAI client: {e}")
    logger.error("""\n🔧 SSL Certificate Error Fix for macOS:
    1. Install certificates: /Applications/Python\ 3.11/Install\ Certificates.command
    2. Or install certifi: pip install --upgrade certifi
    3. Remove hardcoded SSL disable in app.py for production
    """)

# Initialize Jinja2 template environment for system prompts
template_env = None
prompt_config = None
try:
    # Setup Jinja2 environment
    template_dir = os.path.join(os.path.dirname(__file__), 'templates')
    template_env = Environment(
        loader=FileSystemLoader(template_dir),
        trim_blocks=True,
        lstrip_blocks=True
    )
    
    # Load prompt configuration
    config_path = os.path.join(os.path.dirname(__file__), 'config', 'prompt_templates.yaml')
    with open(config_path, 'r') as f:
        prompt_config = yaml.safe_load(f)
    
    logger.info("✅ Jinja2 template environment initialized")
    logger.info(f"✅ Loaded prompt configuration from {config_path}")
except Exception as e:
    logger.error(f"❌ Failed to initialize template environment: {e}")
    logger.warning("   System prompts will use fallback hardcoded version")

# =============================================================================
# AGENT TRACE LOGGER - Dedicated logger for agent input/output traces
# =============================================================================
# This logger is specifically for agent execution traces (inputs/outputs)
# and is sent ONLY to Azure File Share (agent_trace.log)
# 
# Usage:
#   agent_trace_logger.info("[INPUT] Agent: flight_agent, Input: {...}")
#   agent_trace_logger.info("[OUTPUT] Agent: flight_agent, Output: {...}")
#   agent_trace_logger.info("[INPUT-PARALLEL] Agent: hotel_agent, Input: {...}")
#   agent_trace_logger.info("[OUTPUT-PARALLEL] Agent: hotel_agent, Output: {...}")
#
# The logger outputs to:
#   - Local file: logs/agent_trace.log
#   - Azure File Share: fs-dev-app-logs/agent-logs/agent_trace.log (if enabled)
# =============================================================================
agent_trace_logger = logging.getLogger("agent_trace")
agent_trace_logger.setLevel(logging.INFO)
agent_trace_logger.propagate = False  # Don't send to root logger (keeps it separate)

# Local file handler for agent_trace.log
agent_trace_file_handler = logging.FileHandler(logs_dir / "agent_trace.log")
agent_trace_file_handler.setLevel(logging.INFO)
agent_trace_file_handler.setFormatter(logging.Formatter(
    '{"timestamp": "%(asctime)s", "level": "%(levelname)s", "logger": "%(name)s", "phtn_agent_id": "%(phtn_agent_id)s", "app_name": "%(app_name)s", "correlation_id": "%(correlation_id)s", "message": "%(message)s"}',
    datefmt='%Y-%m-%dT%H:%M:%S'
))
agent_trace_file_handler.addFilter(correlation_filter)
agent_trace_file_handler.addFilter(phtn_agent_id_filter)
agent_trace_logger.addHandler(agent_trace_file_handler)

logger.info("✅ Agent trace logger initialized (agent_trace.log)")

# =============================================================================
# Helper function to get base URL dynamically
# =============================================================================
def get_base_url(request: Optional[Request] = None) -> str:
    """
    Get the base URL for the application.

    Works in both local and container environments:
    - If request is provided, uses the request's base URL (works in containers with reverse proxies)
    - Otherwise, uses environment variables or defaults to localhost

    Args:
        request: FastAPI Request object (optional)

    Returns:
        Base URL string (e.g., "http://localhost:5001" or "https://example.com")
    """
    # Try to get from request first (works with reverse proxies, containers, etc.)
    if request:
        # Use request's base URL - this handles:
        # - Containers behind reverse proxies
        # - Different hostnames/domains
        # - HTTPS/HTTP automatically
        base_url = str(request.base_url).rstrip("/")
    else:
        # Fallback: Use environment variables or construct from config
        # Check for explicit base URL
        base_url_env = os.getenv("BASE_URL") or os.getenv("SERVICE_URL")
        if base_url_env:
            base_url = base_url_env.rstrip("/")
        else:
            # Check for host and port separately
            host = os.getenv("HOST", "0.0.0.0")
            port = SERVICE_PORT

            # If host is 0.0.0.0, use localhost for URLs (0.0.0.0 is not a valid URL host)
            if host == "0.0.0.0":
                host = "localhost"

            # Check if HTTPS is enabled
            scheme = "https" if os.getenv("HTTPS", "false").lower() == "true" else "http"
            base_url = f"{scheme}://{host}:{port}"

    sp = SUB_PATH.rstrip("/")
    if sp and not base_url.rstrip("/").endswith(sp):
        base_url = f"{base_url}{sp}"
    return base_url

# Initialize Azure File Share logging from .env file
azure_fileshare_enabled = os.getenv("AZURE_FILESHARE_ENABLED", "false").lower() == "true"

# Azure File Share configuration from .env
AZURE_CONFIG = {
    'connection_string': os.getenv("AZURE_STORAGE_CONNECTION_STRING", ""),
    'share_name': os.getenv("AZURE_FILE_SHARE", "fs-dev-app-logs"),
    'directory_name': os.getenv("AZURE_FILESHARE_DIRECTORY", "agent-logs"),
    'file_name': os.getenv("AZURE_FILESHARE_FILENAME", "super-agent-logs.log"),
    'buffer_size': int(os.getenv("AZURE_FILESHARE_BUFFER_SIZE", "10")),
    'log_format': os.getenv("AZURE_FILESHARE_LOG_FORMAT", "json"),
    'ssl_verify': os.getenv("AZURE_FILESHARE_SSL_VERIFY", "false").lower() == "true"
}

# Initialize the Azure handler based on .env configuration
azure_handler = None
if azure_fileshare_enabled:
    logger.info("Azure File Share logging is ENABLED (from .env file)")
    try:
        # Import handler directly to avoid package initialization issues
        import importlib.util
        azure_handler_path = os.path.join(os.path.dirname(__file__), 'observability', 'azure_fileshare_handler.py')
        spec = importlib.util.spec_from_file_location("azure_fileshare_handler", azure_handler_path)
        azure_handler_module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(azure_handler_module)
        get_azure_fileshare_handler = azure_handler_module.get_azure_fileshare_handler

        # Read values from AZURE_CONFIG (loaded from .env)
        azure_connection_string = AZURE_CONFIG['connection_string']
        azure_share_name = AZURE_CONFIG['share_name']
        azure_directory_name = AZURE_CONFIG['directory_name']
        azure_file_name = AZURE_CONFIG['file_name']
        azure_buffer_size = AZURE_CONFIG['buffer_size']
        azure_log_format = AZURE_CONFIG['log_format']
        azure_ssl_verify = AZURE_CONFIG['ssl_verify']

        # Log connection string status
        if azure_connection_string:
            conn_preview = azure_connection_string[:50] + "..." if len(azure_connection_string) > 50 else azure_connection_string
            logger.info(f"Connection String: {conn_preview}")

        if not azure_connection_string:
            logger.warning("Azure File Share logging disabled: AZURE_STORAGE_CONNECTION_STRING not set")
        else:
            logger.info(f"Share: {azure_share_name}")
            logger.info(f"Directory: {azure_directory_name}")
            logger.info(f"File: {azure_file_name}")
            logger.info(f"Buffer size: {azure_buffer_size}")
            logger.info(f"Format: {azure_log_format}")

            azure_handler = get_azure_fileshare_handler(
                connection_string=azure_connection_string,
                share_name=azure_share_name,
                directory_name=azure_directory_name,
                file_name=azure_file_name,
                buffer_size=azure_buffer_size,
                log_format=azure_log_format,
                ssl_verify=azure_ssl_verify
            )

            # Add Azure handler to root logger with filters
            azure_handler.addFilter(correlation_filter)
            azure_handler.addFilter(phtn_agent_id_filter)
            azure_handler.addFilter(socketio_filter)
            root_logger.addHandler(azure_handler)

            # Test write immediately to verify connection
            try:
                test_log = logging.LogRecord(
                    name="azure_test",
                    level=logging.INFO,
                    pathname="",
                    lineno=0,
                    msg="Azure File Share handler test - initialization successful",
                    args=(),
                    exc_info=None
                )
                azure_handler.emit(test_log)
                azure_handler.flush()  # Force immediate flush
                logger.info("Azure File Share handler initialized and test write completed")
            except Exception as e:
                logger.warning(f"Azure File Share handler initialized but test write failed: {e}")
                import traceback
                traceback.print_exc()

            logger.info("Azure File Share handler initialized and added to logger")
            
            # =============================================================================
            # AGENT TRACE AZURE HANDLER - Separate Azure handler for agent traces only
            # =============================================================================
            try:
                # Create a separate Azure handler specifically for agent traces
                agent_trace_azure_handler = get_azure_fileshare_handler(
                    connection_string=azure_connection_string,
                    share_name=azure_share_name,
                    directory_name=azure_directory_name,
                    file_name="agent_trace.log",  # Separate file for agent traces
                    buffer_size=azure_buffer_size,
                    log_format=azure_log_format,
                    ssl_verify=azure_ssl_verify
                )
                
                # Add filters to agent trace Azure handler
                agent_trace_azure_handler.addFilter(correlation_filter)
                agent_trace_azure_handler.addFilter(phtn_agent_id_filter)
                agent_trace_azure_handler.addFilter(socketio_filter)
                
                # Add Azure handler ONLY to agent_trace logger (not root logger)
                agent_trace_logger.addHandler(agent_trace_azure_handler)
                
                logger.info("✅ Agent trace Azure handler initialized (sends agent_trace.log to Azure)")
                logger.info(f"   Azure File: {azure_share_name}/{azure_directory_name}/agent_trace.log")
            except Exception as e:
                logger.error(f"Failed to initialize Agent Trace Azure handler: {e}")
                import traceback
                traceback.print_exc()
            
    except Exception as e:
        logger.error(f"Failed to initialize Azure File Share logging: {e}")
        import traceback
        traceback.print_exc()
else:
    logger.info("Azure File Share logging is DISABLED")

# Log configuration summary at startup
logger.info("=" * 60)
logger.info("PHTN.AI Super-Agent Framework Starting")
logger.info("=" * 60)
config_summary = get_config_summary()
logger.info(f"Configuration Mode: {config_summary['mode']}")
logger.info(f"Service: {config_summary['service']['name']}:{config_summary['service']['port']}")
logger.info(f"Environment: {config_summary['service']['environment']}")
logger.info(f"Sub-Agents: {config_summary['sub_agents']}")
logger.info(f"Retry: enabled={config_summary['retry']['enabled']}, max={config_summary['retry']['max_retries']}")
logger.info(f"Tracing: enabled={config_summary['tracing']['enabled']}, sampling={config_summary['tracing']['sampling_rate']}")
logger.info(f"Handoff: type={config_summary['handoff']['type']}, flow={config_summary['handoff']['data_flow']}")
logger.info("=" * 60)

# Try to use dynamic orchestrator, fallback to legacy if config not found
try:
    from graph_dynamic import DynamicOrchestrator as Orchestrator
    USE_DYNAMIC_ORCHESTRATOR = True
    print("✅ Using schema-driven DynamicOrchestrator")
except Exception as e:
    print(f"⚠️  Dynamic orchestrator not available ({e}), using legacy Orchestrator")
    from graph import Orchestrator
    USE_DYNAMIC_ORCHESTRATOR = False

# Try to import enhanced_orchestrator (RCA-specific, optional)
try:
    from enhanced_orchestrator import enhanced_orchestrator
    HAS_ENHANCED_ORCHESTRATOR = True
    print("✅ Enhanced RCA orchestrator available")
except Exception as e:
    print(f"⚠️  Enhanced orchestrator not available: {e}")
    print("   This is OK - core orchestration will work without it")
    enhanced_orchestrator = None
    HAS_ENHANCED_ORCHESTRATOR = False


# =============================================================================
# HIGH-VOLUME REQUEST HANDLING - CONCURRENCY CONFIGURATION
# =============================================================================
# These settings enable handling 10,000+ concurrent requests
# Configurable via environment variables for production tuning
# =============================================================================

# Get concurrency limits from environment (with sensible defaults)
MAX_CONCURRENT_ORCHESTRATIONS = int(os.getenv("MAX_CONCURRENT_ORCHESTRATIONS", "100"))
MAX_CONCURRENT_AGENT_CALLS = int(os.getenv("MAX_CONCURRENT_AGENT_CALLS", "500"))
MAX_CONNECTIONS_PER_AGENT = int(os.getenv("HTTPX_MAX_CONNECTIONS", "100"))
CONNECTION_KEEPALIVE = int(os.getenv("HTTPX_KEEPALIVE_EXPIRY", "30"))

# Create concurrency configuration
concurrency_config = ConcurrencyConfig(
    max_concurrent_orchestrations=MAX_CONCURRENT_ORCHESTRATIONS,
    max_concurrent_agent_calls=MAX_CONCURRENT_AGENT_CALLS,
    max_connections_per_agent=MAX_CONNECTIONS_PER_AGENT,
    connection_keepalive=CONNECTION_KEEPALIVE,
    requests_per_second_per_agent=100,  # Rate limiting per agent
    burst_allowance=50  # Allow burst traffic
)

# Global high-volume handler (initialized on startup)
high_volume_handler: Optional[HighVolumeRequestHandler] = None


# =============================================================================
# APPLICATION LIFECYCLE - STARTUP/SHUTDOWN
# =============================================================================

# Global state store instance (for HITL checkpoints)
state_store = None

@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    FastAPI lifespan handler for startup/shutdown.
    
    Initializes:
    - High-volume request handling (connection pools, rate limiters)
    - State store for HITL workflow checkpoints (Redis or in-memory)
    - Orchestrator warm-up
    """
    global high_volume_handler, state_store
    
    # ===== STARTUP =====
    logger.info("🚀 Starting PHTN.AI Super-Agent Framework...")
    
    # Initialize high-volume request handler
    try:
        high_volume_handler = await init_high_volume_handler(
            max_concurrent_orchestrations=MAX_CONCURRENT_ORCHESTRATIONS,
            max_concurrent_agent_calls=MAX_CONCURRENT_AGENT_CALLS
        )
        logger.info(f"✅ High-volume handler initialized:")
        logger.info(f"   Max concurrent orchestrations: {MAX_CONCURRENT_ORCHESTRATIONS}")
        logger.info(f"   Max concurrent agent calls: {MAX_CONCURRENT_AGENT_CALLS}")
        logger.info(f"   Max connections per agent: {MAX_CONNECTIONS_PER_AGENT}")
        logger.info(f"   Connection keep-alive: {CONNECTION_KEEPALIVE}s")
    except Exception as e:
        logger.error(f"❌ Failed to initialize high-volume handler: {e}")
        logger.warning("   Continuing without high-volume optimizations")
    
    # Initialize state store for HITL workflow checkpoints
    try:
        # Get state management config from schema if available
        state_config = {}
        if USE_DYNAMIC_ORCHESTRATOR and hasattr(orch, 'config'):
            state_config = orch.config.stateManagement.dict() if hasattr(orch.config, 'stateManagement') else {}
        
        state_store = initialize_state_store(state_config)
        logger.info(f"✅ State store initialized for HITL checkpoints")
    except Exception as e:
        logger.warning(f"⚠️  State store initialization failed: {e}")
        logger.warning("   HITL workflows will use in-memory storage (not persistent)")
    
    logger.info("✅ PHTN.AI Super-Agent Framework ready to handle requests")
    
    yield  # Application runs
    
    # ===== SHUTDOWN =====
    logger.info("🛑 Shutting down PHTN.AI Super-Agent Framework...")
    
    # Flush all logging handlers before shutdown to ensure logs are persisted to Azure
    logger.info("💾 Flushing logs to persistent handlers (including Azure File Share)...")
    
    # Flush root logger handlers
    for handler in logging.root.handlers[:]:
        try:
            if hasattr(handler, 'flush'):
                handler.flush()
        except Exception as e:
            pass
    
    # Flush agent_trace logger handlers (separate logger)
    for handler in agent_trace_logger.handlers[:]:
        try:
            if hasattr(handler, 'flush'):
                handler.flush()
        except Exception as e:
            pass

    # Graceful shutdown of connection pools
    if high_volume_handler:
        try:
            await high_volume_handler.shutdown()
            logger.info("✅ High-volume handler shutdown complete")
        except Exception as e:
            logger.error(f"⚠️  Error during shutdown: {e}")
    
    # Final flush after shutdown
    for handler in logging.root.handlers[:]:
        try:
            if hasattr(handler, 'flush'):
                handler.flush()
            if hasattr(handler, 'close'):
                handler.close()
        except Exception as e:
            pass
    
    # Final flush for agent_trace logger
    for handler in agent_trace_logger.handlers[:]:
        try:
            if hasattr(handler, 'flush'):
                handler.flush()
            if hasattr(handler, 'close'):
                handler.close()
        except Exception as e:
            pass

    logger.info("👋 PHTN.AI Super-Agent Framework stopped")


payment_api = FastAPI(
    title="PHTN.AI Super-Agent Framework",
    description="Enterprise multi-agent orchestration platform with high-volume request handling",
    version="1.0.0",
    lifespan=lifespan
)

# Initialize orchestrator first
try:
    orch = Orchestrator()
    print(f"✅ Orchestrator initialized successfully")
    if USE_DYNAMIC_ORCHESTRATOR:
        print(f"   Using schema: {orch.config.orchestrationMetadata.name}")
        
        # Initialize PHTN Agent ID builder from orchestration config (v8 - 18 parts with AGENT-TYPE)
        phtn_builder = init_phtn_agent_id(orch.config)
        print(f"✅ PHTN Agent ID Builder initialized (v8 - 18 parts with AGENT-TYPE)")
        print(f"   Tenant: {phtn_builder.config.tenant_group}|{phtn_builder.config.tenant}")
        print(f"   Domain/Team: {phtn_builder.config.domain}|{phtn_builder.config.team}")
        print(f"   Super Agent: {phtn_builder.config.super_agent_id}")
        print(f"   Super Agent Instance: {phtn_builder.config.super_agent_instance_id or 'N/A'}")
        print(f"   Environment: {phtn_builder.config.environment}")
        print(f"   Header: {PHTN_AGENT_ID_HEADER}")
        print(f"   App Name Header: {PHTN_APP_NAME_HEADER}")
except Exception as e:
    print(f"❌ Failed to initialize orchestrator: {e}")
    raise

# Derive a short run-id prefix from the schema workflowId (generic, not hardcoded)
# e.g. "s2j-conversion-workflow-001" → "s2j"
# e.g. "rca-analysis-workflow-001"   → "rca"
def _derive_run_prefix() -> str:
    try:
        if USE_DYNAMIC_ORCHESTRATOR and hasattr(orch, 'config'):
            wf_id: str = orch.config.workflowId or ""
            # Take the first hyphen-separated token (up to 8 chars) as the prefix
            prefix = wf_id.split("-")[0][:8] if wf_id else ""
            return prefix or SUPER_AGENT_NAME.split("_")[0][:8]
    except Exception:
        pass
    return SUPER_AGENT_NAME.split("_")[0][:8]

RUN_ID_PREFIX = _derive_run_prefix()
print(f"✅ Run ID prefix derived from schema: '{RUN_ID_PREFIX}'")

# Initialize observability from schema
metrics_collector: Optional[MetricsCollector] = None
try:
    if USE_DYNAMIC_ORCHESTRATOR and hasattr(orch, 'config'):
        metrics_collector = initialize_observability(orch.config)
        print(f"✅ Observability initialized from schema")
    else:
        # Create default observability config for legacy mode
        print(f"⚠️  Using default observability (no schema)")
except Exception as e:
    print(f"⚠️  Observability initialization failed: {e}")
    print("   Metrics will use basic fallback")

# Add Correlation ID middleware for distributed tracing
# This must be added before CORS middleware to ensure correlation ID is set first
payment_api.add_middleware(CorrelationIdMiddleware)

# Enable CORS for React development
payment_api.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=[CORRELATION_ID_HEADER, "X-Request-ID", "X-Trace-ID"],
)

# Mount static files if dashboard exists
dashboard_path = Path(__file__).parent / "dashboard" / "build"
if dashboard_path.exists() and (dashboard_path / "index.html").exists():
    payment_api.mount("/dashboard", StaticFiles(directory=str(dashboard_path), html=True), name="dashboard")
    logger.info(f"✅ Dashboard mounted at {SUB_PATH}/dashboard (path: {dashboard_path})")
    logger.info(f"   Dashboard files: {list(dashboard_path.glob('*'))[:10]}")  # Log first 10 files
    
    # Add direct route for chat UI
    @payment_api.get("/chat")
    async def chat_ui():
        """Serve the S2S IVR Chat UI"""
        chat_file = dashboard_path / "chat.html"
        if chat_file.exists():
            return FileResponse(str(chat_file))
        return {"error": "Chat UI not found", "path": str(chat_file)}
else:
    logger.warning(f"⚠️  Dashboard not found at {dashboard_path} - dashboard will not be available")
    logger.warning(f"   Path exists: {dashboard_path.exists()}, index.html exists: {(dashboard_path / 'index.html').exists() if dashboard_path.exists() else False}")

# Global orchestration status tracker for real-time updates
class OrchestrationTracker:
    def __init__(self, orchestrator=None):
        # Initialize agent_statuses with all agents in idle state
        agent_statuses = {}
        self.super_agent_name = None  # Store super agent name for later reference
        self.agent_to_node_map = {}  # Map agent names to node IDs
        self.node_to_agent_map = {}  # Map node IDs to agent numbers (1-7)
        
        # Try to get agents from orchestrator config, fallback to hardcoded
        if orchestrator and USE_DYNAMIC_ORCHESTRATOR and hasattr(orchestrator, 'config'):
            try:
                # Get super agent name from config
                super_agent_name = orchestrator.config.superAgent.name
                self.super_agent_name = super_agent_name  # Store it
                agent_statuses[super_agent_name] = {
                    "status": "idle",
                    "start_time": None,
                    "end_time": None,
                    "duration": None
                }
                
                # Get sub-agents from config and build node mapping
                sub_agents_list = []
                for idx, agent in enumerate(orchestrator.config.subAgents):
                    agent_statuses[agent.name] = {
                        "status": "idle",
                        "start_time": None,
                        "end_time": None,
                        "duration": None
                    }
                    sub_agents_list.append(agent.name)
                    # Map agent name to agent number (1-based)
                    self.agent_to_node_map[agent.name] = idx + 1
                
                # Build node to agent mapping from workflow nodes
                if hasattr(orchestrator.config, 'workflow') and orchestrator.config.workflow:
                    for node in orchestrator.config.workflow.nodes:
                        if node.agentId:
                            # Find agent number by agentId
                            for idx, agent in enumerate(orchestrator.config.subAgents):
                                if agent.id == node.agentId:
                                    self.node_to_agent_map[node.id] = idx + 1
                                    break
                
                total_agents = len(orchestrator.config.subAgents) + 1  # +1 for super agent
                print(f"✅ OrchestrationTracker initialized with {total_agents} agents from schema (1 super + {len(sub_agents_list)} sub-agents)")
                print(f"   Node to Agent mapping: {self.node_to_agent_map}")
                
            except Exception as e:
                print(f"⚠️  Failed to load agents from config: {e}, using legacy config")
                # Fallback to legacy
                agent_statuses = self._init_legacy_agents()
                total_agents = len(SUB_AGENTS) + 1
        else:
            # Legacy initialization
            agent_statuses = self._init_legacy_agents()
            total_agents = len(SUB_AGENTS) + 1
        
        self.current_status = {
            "orchestration_active": False,
            "current_agent": None,
            "current_node": None,
            "current_agent_num": None,
            "agent_statuses": agent_statuses,
            "node_statuses": {},  # Track node-level status
            "start_time": None,
            "progress": 0,
            "total_agents": total_agents,
            "workflow_state": "idle",  # idle, running, paused_hitl, stopped, completed
            "hitl_pending": None,  # HITL details if waiting
            "stop_reason": None  # Reason if stopped
        }
        self.subscribers = []
    
    def _init_legacy_agents(self):
        """Initialize agents using legacy hardcoded config"""
        agent_statuses = {}
        
        # Add super agent first — name comes from schema; generic fallback is "super_agent"
        agent_statuses[SUPER_AGENT_NAME] = {
            "status": "idle",
            "start_time": None,
            "end_time": None,
            "duration": None
        }
        
        # Add all sub-agents
        for agent in SUB_AGENTS:
            agent_statuses[agent["name"]] = {
                "status": "idle",
                "start_time": None,
                "end_time": None,
                "duration": None
            }
        
        # Add notification agent (called separately after incident creation)
        agent_statuses[NOTIFICATION_AGENT["name"]] = {
            "status": "idle",
            "start_time": None,
            "end_time": None,
            "duration": None
        }
        
        return agent_statuses
    
    def start_orchestration(self):
        """Mark orchestration as started"""
        self.current_status["orchestration_active"] = True
        self.current_status["start_time"] = datetime.utcnow().isoformat()
        self.current_status["progress"] = 0
        
        # Set super agent to processing (use stored name, fallback to first agent)
        super_agent_name = self.super_agent_name if self.super_agent_name else (
            list(self.current_status["agent_statuses"].keys())[0] if self.current_status["agent_statuses"] else SUPER_AGENT_NAME
        )
        logger.info(f"📊 [TRACKER] Starting orchestration, setting super-agent '{super_agent_name}' to processing")
        if super_agent_name in self.current_status["agent_statuses"]:
            self.current_status["agent_statuses"][super_agent_name] = {
                "status": "processing",
                "start_time": datetime.utcnow().isoformat(),
                "end_time": None,
                "duration": None
            }
        
        # Reset all other agent statuses to idle
        for agent_name in list(self.current_status["agent_statuses"].keys())[1:]:
            self.current_status["agent_statuses"][agent_name] = {
                "status": "idle",
                "start_time": None,
                "end_time": None,
                "duration": None
            }
    
    def update_agent_status(self, agent_name: str, status: str):
        """Update specific agent status (idle/processing/completed/error)"""
        logger.info(f"📊 [TRACKER] Updating agent '{agent_name}' status to '{status}'")
        
        if agent_name not in self.current_status["agent_statuses"]:
            self.current_status["agent_statuses"][agent_name] = {}
            logger.info(f"   Created new status entry for agent: {agent_name}")
        
        agent_status = self.current_status["agent_statuses"][agent_name]
        agent_status["status"] = status
        logger.info(f"   Current agent statuses: {list(self.current_status['agent_statuses'].keys())}")
        
        if status == "processing":
            agent_status["start_time"] = datetime.utcnow().isoformat()
            self.current_status["current_agent"] = agent_name
        elif status in ["completed", "error"]:
            agent_status["end_time"] = datetime.utcnow().isoformat()
            if agent_status.get("start_time"):
                start = datetime.fromisoformat(agent_status["start_time"])
                end = datetime.fromisoformat(agent_status["end_time"])
                agent_status["duration"] = (end - start).total_seconds()
            
            # Update progress
            completed = sum(1 for s in self.current_status["agent_statuses"].values() 
                          if s.get("status") == "completed")
            self.current_status["progress"] = int((completed / self.current_status["total_agents"]) * 100)
    
    def complete_orchestration(self):
        """Mark orchestration as completed"""
        self.current_status["orchestration_active"] = False
        self.current_status["current_agent"] = None
        self.current_status["progress"] = 100
        
        # Mark super agent as completed (use stored name, fallback to first agent)
        super_agent_name = self.super_agent_name if self.super_agent_name else (
            list(self.current_status["agent_statuses"].keys())[0] if self.current_status["agent_statuses"] else SUPER_AGENT_NAME
        )
        logger.info(f"📊 [TRACKER] Completing orchestration, marking super-agent '{super_agent_name}' as completed")
        
        if super_agent_name in self.current_status["agent_statuses"]:
            super_agent_status = self.current_status["agent_statuses"][super_agent_name]
            super_agent_status["status"] = "completed"
            super_agent_status["end_time"] = datetime.utcnow().isoformat()
            if super_agent_status.get("start_time"):
                start = datetime.fromisoformat(super_agent_status["start_time"])
                end = datetime.fromisoformat(super_agent_status["end_time"])
                super_agent_status["duration"] = (end - start).total_seconds()
            logger.info(f"   ✅ Super-agent status set to 'completed' with duration: {super_agent_status.get('duration')}s")
        else:
            logger.warning(f"   ⚠️  Super-agent '{super_agent_name}' not found in agent_statuses: {list(self.current_status['agent_statuses'].keys())}")
    
    def get_status(self):
        """Get current orchestration status"""
        return self.current_status.copy()
    
    def update_node_status(self, node_id: str, status: str, details: dict = None):
        """Update workflow node status for UI tracking"""
        logger.info(f"📊 [TRACKER] Node '{node_id}' status: {status}")
        
        self.current_status["node_statuses"][node_id] = {
            "status": status,
            "timestamp": datetime.utcnow().isoformat(),
            "details": details or {}
        }
        self.current_status["current_node"] = node_id if status == "processing" else self.current_status["current_node"]
        
        # Map node to agent number for UI
        if node_id in self.node_to_agent_map:
            agent_num = self.node_to_agent_map[node_id]
            self.current_status["current_agent_num"] = agent_num if status == "processing" else self.current_status["current_agent_num"]
    
    def set_workflow_state(self, state: str, reason: str = None):
        """Set overall workflow state: idle, running, paused_hitl, stopped, completed"""
        logger.info(f"📊 [TRACKER] Workflow state: {state}" + (f" - {reason}" if reason else ""))
        self.current_status["workflow_state"] = state
        if state == "stopped":
            self.current_status["stop_reason"] = reason
    
    def set_hitl_pending(self, hitl_info: dict):
        """Set HITL pending state when waiting for human approval"""
        logger.info(f"📊 [TRACKER] HITL pending: {hitl_info.get('type', 'unknown')}")
        self.current_status["workflow_state"] = "paused_hitl"
        self.current_status["hitl_pending"] = {
            **hitl_info,
            "timestamp": datetime.utcnow().isoformat()
        }
    
    def clear_hitl_pending(self, decision: str):
        """Clear HITL pending state after decision"""
        logger.info(f"📊 [TRACKER] HITL resolved: {decision}")
        self.current_status["hitl_pending"] = None
        self.current_status["workflow_state"] = "running" if decision == "approved" else "stopped"
    
    def reset(self):
        """Reset tracker for new orchestration"""
        for agent_name in self.current_status["agent_statuses"]:
            self.current_status["agent_statuses"][agent_name] = {
                "status": "idle",
                "start_time": None,
                "end_time": None,
                "duration": None
            }
        self.current_status["node_statuses"] = {}
        self.current_status["current_node"] = None
        self.current_status["current_agent_num"] = None
        self.current_status["workflow_state"] = "idle"
        self.current_status["hitl_pending"] = None
        self.current_status["stop_reason"] = None
        self.current_status["progress"] = 0

# Global tracker instance (pass orchestrator for dynamic agent loading)
orchestration_tracker = OrchestrationTracker(orchestrator=orch)

# Initialize the tracker in the graph module
if USE_DYNAMIC_ORCHESTRATOR:
    from graph_dynamic import set_orchestration_tracker
    set_orchestration_tracker(orchestration_tracker)
    # Also set on WorkflowBuilder since it was created before the tracker existed
    if hasattr(orch, 'workflow_builder') and orch.workflow_builder:
        orch.workflow_builder.orchestration_tracker = orchestration_tracker
        print("📊 Tracker set on WorkflowBuilderV2 for sub-agent status updates")
else:
    from graph import set_orchestration_tracker
    set_orchestration_tracker(orchestration_tracker)

# Set the tracker on the enhanced orchestrator so it can update notification agent status
if HAS_ENHANCED_ORCHESTRATOR and enhanced_orchestrator:
    enhanced_orchestrator.orchestration_tracker = orchestration_tracker

class RPCRequest(BaseModel):
    jsonrpc: str
    method: str
    params: Optional[dict] = None
    id: Optional[Union[str, int]] = None

class PromptRequest(BaseModel):
    """Request model for natural language prompt conversion"""
    prompt: str
    
    class Config:
        json_schema_extra = {
            "example": {
                "prompt": "Book a business class flight from New York to Los Angeles for John Doe departing Feb 15 returning Feb 20"
            }
        }

class PromptResponse(BaseModel):
    """Response model for prompt conversion and execution"""
    jsonrpc: str
    id: Union[str, int]
    result: Optional[dict] = None
    error: Optional[dict] = None
    _metadata: Optional[dict] = None
    
    class Config:
        json_schema_extra = {
            "example": {
                "jsonrpc": "2.0",
                "id": 1,
                "result": {
                    "status": "success",
                    "booking_id": "BK123456"
                },
                "_metadata": {
                    "original_prompt": "Book a flight...",
                    "tokens_used": 245,
                    "model": "gpt-4o"
                }
            }
        }

async def get_agent_card(request: Optional[Request] = None):
    from datetime import datetime
    
    # Use schema data if available (dynamic orchestrator)
    if USE_DYNAMIC_ORCHESTRATOR and hasattr(orch, 'config'):
        config = orch.config
        agent_name = config.superAgent.name
        agent_description = config.orchestrationMetadata.description
        agent_version = config.orchestrationMetadata.version
    else:
        # Fallback to config.py values
        agent_name = SUPER_AGENT_NAME
        agent_description = "Root Cause Analysis super-agent orchestrating trace, log, and metrics analysis via A2A JSON-RPC."
        agent_version = "1.0.0"
    
    return {
        # Mandatory fields per Agent Card v1.0 Schema Specification
        "schemaVersion": "1.0",
        "id": agent_name,
        "name": agent_name,
        "description": agent_description,
        "version": agent_version,
        "url": get_base_url(request),
        "authSchemes": [
            {
                "scheme": "none",
                "description": "No authentication required for development environment"
            }
        ],
        "skills": [
            {
                "id": "agent.execute",
                "name": "Agent Orchestration",
                "description": "Orchestrates root cause analysis using trace, log, metrics and historical data analysis",
                "tags": ["rca", "root-cause-analysis", "trace-analysis", "log-analysis", "metrics", "orchestration"],
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "task": {"type": "string", "description": "Task description"},
                        "source": {"type": "string", "description": "Source system"},
                        "target": {"type": "string", "description": "Target system"},
                        "requirements": {"type": "array", "items": {"type": "string"}}
                    }
                },
                "outputSchema": {
                    "type": "object",
                    "properties": {
                        "output": {"type": "object", "description": "Final orchestrated result"},
                        "context": {"type": "object", "description": "Execution context"}
                    }
                }
            },
            {
                "id": "health.check",
                "name": "Health Check",
                "description": "Returns the health status of the agent",
                "tags": ["health", "status", "monitoring"],
                "inputSchema": {"type": "object"},
                "outputSchema": {
                    "type": "object",
                    "properties": {
                        "status": {"type": "string", "enum": ["ok", "error"]},
                        "name": {"type": "string"},
                        "version": {"type": "string"}
                    }
                }
            }
        ],
        
        # A2A Inspector required fields
        "defaultInputModes": ["text"],
        "defaultOutputModes": ["text"],
        "capabilities": {
            "orchestration": True,
            "handoff": True,
            "a2a-jsonrpc": True,
            "multi-agent": True,
            "langgraph": True
        },
        
        # Recommended fields
        "lastUpdated": datetime.utcnow().isoformat() + "Z",
        "tags": ["rca", "root-cause-analysis", "trace-analysis", "log-analysis", "metrics", "orchestration", "jsonrpc", "a2a"],
        "contact": {
            "name": "PHTN Agent Management Platform",
            "url": f"{get_base_url()}/_a2a/card"
        },
        "license": "MIT",
        
        # Legacy compatibility fields
        "rpc": {"url": f"{get_base_url()}/rpc", "protocol": "jsonrpc-2.0", "methods": ["health.check", "a2a.describe", "agent.execute", "ping", "agent.info", "agent.capabilities", "agent.status", "message.send", "agent.message"]},
        "auth": {"type": "none"},
    }

@payment_api.post("/_a2a/card")
@payment_api.get("/_a2a/card")
async def a2a_card(request: Request):
    return await get_agent_card(request)

@payment_api.get("/.well-known/agent-card.json")
async def wellknown_agent_card(request: Request):
    return await get_agent_card(request)

@payment_api.get("/")
async def root(request: Request):
    """Root endpoint for basic agent information"""
    # Use schema data if available
    if USE_DYNAMIC_ORCHESTRATOR and hasattr(orch, 'config'):
        config = orch.config
        agent_name = config.superAgent.name
        agent_description = config.orchestrationMetadata.description
        agent_version = config.orchestrationMetadata.version
    else:
        agent_name = SUPER_AGENT_NAME
        agent_description = "Root Cause Analysis super-agent orchestrating trace, log, and metrics analysis via A2A JSON-RPC"
        agent_version = "1.0.0"
    
    # Check if dashboard is available
    dashboard_path = Path(__file__).parent / "dashboard" / "build"
    dashboard_available = dashboard_path.exists()

    # Get base URL dynamically (works in containers and local)
    base_url = get_base_url(request)

    response = {
        "agent": agent_name,
        "version": agent_version,
        "status": "online",
        "description": agent_description,
        "endpoints": {
            "rpc": f"{base_url}/rpc",
            "agent_card": f"{base_url}/.well-known/agent-card.json",
            "a2a_card": f"{base_url}/_a2a/card"
        },
        "message": "Use POST /rpc with JSON-RPC 2.0 format for agent interactions"
    }

    # Add dashboard endpoint if available
    if dashboard_available:
        response["endpoints"]["dashboard"] = f"{base_url}/dashboard/"

    return response

@payment_api.post("/")
async def root_message(request: dict):
    """Handle direct messaging at root endpoint"""
    from datetime import datetime
    
    # If it's a JSON-RPC request, forward to the RPC handler
    if isinstance(request, dict) and request.get("jsonrpc") == "2.0":
        rpc_req = RPCRequest(**request)
        return await rpc(rpc_req)
    
    # Otherwise, treat it as a direct message to the agent
    try:
        result = await orch.run(request)
        return {
            "status": "success",
            "result": result,
            "agent": SUPER_AGENT_NAME,
            "timestamp": datetime.utcnow().isoformat() + "Z"
        }
    except Exception as e:
        return {
            "status": "error", 
            "error": str(e),
            "agent": SUPER_AGENT_NAME,
            "timestamp": datetime.utcnow().isoformat() + "Z"
        }

# ---------------------------------------------------------------------------
# S2J Dashboard: upload project + start conversion
# ---------------------------------------------------------------------------
import shutil
import uuid as _uuid
import zipfile
import tarfile
import fnmatch

UPLOAD_DIR = Path(__file__).parent / "uploads"
OUTPUT_DIR = Path(__file__).parent / "outputs"

KNOWN_FRAMEWORKS = [
    "Zinc", "Seaside", "Morphic", "GLORP", "Magritte", "Roassal",
    "Pillar", "Spec", "Glamour", "Fuel", "Pharo", "Squeak",
]


def _extract_project_sources(archive_path: str, file_processing_cfg: dict) -> tuple:
    """
    Generic source extractor driven by PHTN-SCHEMA.json fileProcessing config.

    Reads extraction rules from the schema:
    - Rule with sourceType == "primary" (or first rule without sourceType) → primary sources
      (e.g. Smalltalk .st/.cs for S2J, Python .py for another project)
    - Rule with sourceType == "sql" → SQL/DDL sources for data-layer conversion

    Returns (primary_sources, sql_sources, project_metadata).
    """
    rules = file_processing_cfg.get("extractionRules", [])

    # Separate rules by sourceType
    primary_rule: dict = {}
    sql_rule: dict = {}
    for rule in rules:
        src_type = rule.get("sourceType", "primary")
        if src_type == "sql":
            sql_rule = rule
        else:
            if not primary_rule:
                primary_rule = rule

    # Derive extensions from schema rules (generic — not hardcoded to Smalltalk)
    primary_extensions = tuple(primary_rule.get("fileExtensions", [".st", ".cs"]))
    sql_extensions = tuple(sql_rule.get("fileExtensions", [".sql", ".ddl", ".dml", ".pgsql", ".psql"]))

    exclude = primary_rule.get("excludePatterns", ["__MACOSX/**", ".git/**"])
    encoding = primary_rule.get("encoding", "utf-8")
    max_file_mb = primary_rule.get("maxFileSizeMb", 50)

    primary_sources = []
    sql_sources = []
    all_filenames = []

    def _should_exclude(name: str) -> bool:
        for pat in exclude:
            if fnmatch.fnmatch(name, pat):
                return True
        return False

    def _read_entry(content_bytes: bytes) -> str:
        return content_bytes.decode(encoding, errors="replace")

    def _classify_and_append(fname: str, content: str):
        fname_lower = fname.lower()
        if fname_lower.endswith(primary_extensions):
            primary_sources.append({"filename": fname, "content": content})
        elif fname_lower.endswith(sql_extensions):
            sql_sources.append({"filename": fname, "content": content})

    if zipfile.is_zipfile(archive_path):
        with zipfile.ZipFile(archive_path, "r") as zf:
            for info in zf.infolist():
                if info.is_dir():
                    continue
                if _should_exclude(info.filename):
                    continue
                all_filenames.append(info.filename)
                if info.file_size > max_file_mb * 1024 * 1024:
                    continue
                try:
                    _classify_and_append(info.filename, _read_entry(zf.read(info.filename)))
                except Exception:
                    pass
    elif tarfile.is_tarfile(archive_path):
        with tarfile.open(archive_path, "r:*") as tf:
            for member in tf.getmembers():
                if not member.isfile():
                    continue
                if _should_exclude(member.name):
                    continue
                all_filenames.append(member.name)
                if member.size > max_file_mb * 1024 * 1024:
                    continue
                try:
                    f = tf.extractfile(member)
                    if f:
                        _classify_and_append(member.name, _read_entry(f.read()))
                except Exception:
                    pass

    meta_cfg = file_processing_cfg.get("projectMetadataExtraction", {})
    metadata = {
        "total_files_in_archive": len(all_filenames),
        "primary_source_count": len(primary_sources),
        "sql_source_count": len(sql_sources),
        "total_primary_lines": sum(s["content"].count("\n") + 1 for s in primary_sources),
        "total_sql_lines": sum(s["content"].count("\n") + 1 for s in sql_sources),
        # Keep backward-compat key so existing callers still work
        "smalltalk_source_count": len(primary_sources),
        "total_source_lines": sum(s["content"].count("\n") + 1 for s in primary_sources),
    }

    if meta_cfg.get("detectFrameworks", True):
        all_content = " ".join(s["content"] for s in primary_sources[:50])
        detected = [fw for fw in KNOWN_FRAMEWORKS if fw.lower() in all_content.lower()]
        metadata["frameworks_detected"] = detected

    if meta_cfg.get("detectTestSuites", True):
        test_files = [s["filename"] for s in primary_sources if "test" in s["filename"].lower()]
        metadata["test_file_count"] = len(test_files)

    return primary_sources, sql_sources, metadata


# Keep the old name as an alias so any external callers still work
_extract_smalltalk_sources = _extract_project_sources


@payment_api.post("/api/conversion/start")
async def start_conversion(
    file: UploadFile = File(...),
    java_version: str = Form("Java 21"),
    framework: str = Form("Spring Boot"),
    build_system: str = Form("Maven"),
    ui_target: str = Form("None"),
    db_target: str = Form("None"),
    data_migration_target: str = Form("MongoDB"),
    smalltalk_dialect: str = Form("Cincom Object Studio 8.x"),
    source_framework: str = Form("Seaside"),
    conversion_type: str = Form("middleware"),
):
    """
    Accept a Smalltalk project archive, persist it, extract sources using
    the fileProcessing config from PHTN-SCHEMA.json, and kick off the
    orchestration pipeline.
    """
    run_id = f"run-{datetime.utcnow().strftime('%Y-%m-%d')}-{RUN_ID_PREFIX}-{str(_uuid.uuid4())[:8]}"

    # Persist the uploaded file
    run_upload_dir = UPLOAD_DIR / run_id
    run_upload_dir.mkdir(parents=True, exist_ok=True)
    dest = run_upload_dir / (file.filename or "project.zip")
    with open(dest, "wb") as f:
        shutil.copyfileobj(file.file, f)
    logger.info(f"📦 Uploaded {file.filename} ({dest.stat().st_size} bytes) -> {dest}")

    # Extract Smalltalk sources from the archive using fileProcessing config
    file_processing_cfg = {}
    schema_path = Path(__file__).parent / ".phtnai" / "PHTN-SCHEMA.json"
    if schema_path.exists():
        try:
            with open(schema_path) as sf:
                schema_data = json.load(sf)
            file_processing_cfg = schema_data.get("fileProcessing", {})
        except Exception as e:
            logger.warning(f"Could not read fileProcessing config: {e}")

    primary_sources, sql_sources, project_metadata = _extract_project_sources(
        str(dest), file_processing_cfg
    )
    logger.info(
        f"📂 Extracted {len(primary_sources)} primary source files "
        f"({project_metadata.get('total_primary_lines', 0)} lines), "
        f"{len(sql_sources)} SQL files ({project_metadata.get('total_sql_lines', 0)} lines)"
    )

    # Prepare output dir
    run_output_dir = OUTPUT_DIR / run_id
    run_output_dir.mkdir(parents=True, exist_ok=True)

    # Build the orchestration input payload — generic keys, schema-driven
    orchestration_input = {
        "run_id": run_id,
        "project_file": str(dest),
        "project_name": (file.filename or "project.zip").rsplit(".", 1)[0],
        # Generic key: primary_sources covers any language (Smalltalk, Python, etc.)
        # Also kept as smalltalk_sources for backward compatibility with existing agents
        "primary_sources": primary_sources,
        "smalltalk_sources": primary_sources,
        "sql_sources": sql_sources,
        "project_metadata": project_metadata,
        "conversion_config": {
            "java_version": java_version,
            "framework": framework,
            "build_system": build_system,
            "ui_target": ui_target,
            "db_target": db_target,
            "data_migration_target": data_migration_target,
            "source_dialect": smalltalk_dialect,    # generic: source language dialect
            "smalltalk_dialect": smalltalk_dialect,  # backward compat
            "source_framework": source_framework,
            "conversion_type": conversion_type,
        },
        "output_dir": str(run_output_dir),
    }

    # Fire orchestration in background so the HTTP response returns immediately
    async def _run_orchestration():
        try:
            result = await orch.run(orchestration_input)
            logger.info(f"✅ Orchestration {run_id} completed")
            summary_path = run_output_dir / "result.json"
            summary_path.write_text(json.dumps(result, default=str, indent=2))
            _extract_output_artifacts(result, run_output_dir, orchestration_input.get("project_name", "project"))
        except Exception as exc:
            logger.error(f"❌ Orchestration {run_id} failed: {exc}")

    asyncio.create_task(_run_orchestration())

    return {
        "status": "started",
        "run_id": run_id,
        "project_name": orchestration_input["project_name"],
        "sources_extracted": len(primary_sources),
        "sql_sources_extracted": len(sql_sources),
        "project_metadata": project_metadata,
        "config": orchestration_input["conversion_config"],
        "message": "Orchestration started. Subscribe to /api/orchestration-status/stream for progress.",
        "timestamp": datetime.utcnow().isoformat() + "Z",
    }


def _find_in_agent_results(output: dict, keys: list) -> Any:
    """Search for data in the orchestration output by trying multiple key names.
    
    Looks in top-level output, then in node_results/agent_results/step_results containers.
    Returns the first non-empty match found.
    """
    if not isinstance(output, dict):
        return None

    for key in keys:
        val = output.get(key)
        if val:
            return val

    for container_key in ("node_results", "agent_results", "step_results"):
        container = output.get(container_key)
        if isinstance(container, dict):
            for v in container.values():
                if isinstance(v, dict):
                    for key in keys:
                        val = v.get(key)
                        if val:
                            return val
        elif isinstance(container, list):
            for v in container:
                if isinstance(v, dict):
                    for key in keys:
                        val = v.get(key)
                        if val:
                            return val
    return None


def _extract_output_artifacts(result: dict, run_output_dir: Path, project_name: str):
    """Extract downloadable artifacts from the orchestration result into the run output directory."""
    try:
        run_output_dir.mkdir(parents=True, exist_ok=True)
        output = result.get("output", result) if isinstance(result, dict) else result

        java_sources = {}
        config_files_map = {}
        test_files = {}
        shim_files = {}
        react_sources = {}
        react_tests = {}
        api_client_files = {}
        mongodb_schemas = {}
        spring_data_repos = {}
        etl_scripts = {}

        def _collect_files(obj, prefix=""):
            if not isinstance(obj, dict):
                return
            for key in ("java_source_files", "java_source"):
                val = obj.get(key)
                if isinstance(val, dict):
                    for fp, content in val.items():
                        if isinstance(content, str) and content.strip():
                            java_sources[fp] = content
            for key in ("config_files", "config"):
                val = obj.get(key)
                if isinstance(val, dict):
                    for fp, content in val.items():
                        if isinstance(content, str) and content.strip():
                            config_files_map[fp] = content
            for key in ("junit_test_files", "java_tests"):
                val = obj.get(key)
                if isinstance(val, dict):
                    for fp, content in val.items():
                        if isinstance(content, str) and content.strip():
                            test_files[fp] = content
            for key in ("shim_library_files", "shim_library"):
                val = obj.get(key)
                if isinstance(val, dict):
                    for fp, content in val.items():
                        if isinstance(content, str) and content.strip():
                            shim_files[fp] = content
            for key in ("react_source_files", "react_components", "react_source"):
                val = obj.get(key)
                if isinstance(val, dict):
                    for fp, content in val.items():
                        if isinstance(content, str) and content.strip():
                            react_sources[fp] = content
            for key in ("jest_test_files", "react_tests"):
                val = obj.get(key)
                if isinstance(val, dict):
                    for fp, content in val.items():
                        if isinstance(content, str) and content.strip():
                            react_tests[fp] = content
            for key in ("api_client_files", "api_layer"):
                val = obj.get(key)
                if isinstance(val, dict):
                    for fp, content in val.items():
                        if isinstance(content, str) and content.strip():
                            api_client_files[fp] = content
            for key in ("mongodb_schemas", "document_schemas", "mongo_schemas"):
                val = obj.get(key)
                if isinstance(val, dict):
                    for fp, content in val.items():
                        if isinstance(content, str) and content.strip():
                            mongodb_schemas[fp] = content
                elif isinstance(val, list):
                    for i, item in enumerate(val):
                        if isinstance(item, dict):
                            name = item.get("collection", item.get("name", f"schema_{i}"))
                            mongodb_schemas[f"{name}_schema.json"] = json.dumps(item, indent=2, default=str)
            for key in ("spring_data_repositories", "repositories", "repo_files"):
                val = obj.get(key)
                if isinstance(val, dict):
                    for fp, content in val.items():
                        if isinstance(content, str) and content.strip():
                            spring_data_repos[fp] = content
            for key in ("etl_migration_scripts", "etl_scripts", "migration_scripts"):
                val = obj.get(key)
                if isinstance(val, dict):
                    for fp, content in val.items():
                        if isinstance(content, str) and content.strip():
                            etl_scripts[fp] = content

        _collect_files(output)
        for key in ("node_results", "agent_results", "step_results"):
            container = output.get(key)
            if isinstance(container, dict):
                for v in container.values():
                    if isinstance(v, dict):
                        _collect_files(v)
            elif isinstance(container, list):
                for v in container:
                    if isinstance(v, dict):
                        _collect_files(v)

        if isinstance(result, dict):
            for top_key in ("shared_state", "agent_outputs"):
                top_container = result.get(top_key)
                if isinstance(top_container, dict):
                    _collect_files(top_container)
                    for v in top_container.values():
                        if isinstance(v, dict):
                            _collect_files(v)

        import zipfile as _zf

        middleware_files = {}
        middleware_files.update(java_sources)
        middleware_files.update(config_files_map)
        middleware_files.update(test_files)
        middleware_files.update(shim_files)
        if middleware_files:
            zip_path = run_output_dir / f"{project_name}-java.zip"
            with _zf.ZipFile(zip_path, "w", _zf.ZIP_DEFLATED) as zf:
                for fp, content in middleware_files.items():
                    zf.writestr(fp, content)
            logger.info(f"Created Java zip: {zip_path} ({zip_path.stat().st_size} bytes)")

        web_files = {}
        web_files.update(react_sources)
        web_files.update(react_tests)
        web_files.update(api_client_files)
        if web_files:
            zip_path = run_output_dir / f"{project_name}-react.zip"
            with _zf.ZipFile(zip_path, "w", _zf.ZIP_DEFLATED) as zf:
                for fp, content in web_files.items():
                    zf.writestr(fp, content)
            logger.info(f"Created React zip: {zip_path} ({zip_path.stat().st_size} bytes)")

        data_files = {}
        data_files.update(mongodb_schemas)
        data_files.update(spring_data_repos)
        data_files.update(etl_scripts)
        if data_files:
            zip_path = run_output_dir / f"{project_name}-mongodb.zip"
            with _zf.ZipFile(zip_path, "w", _zf.ZIP_DEFLATED) as zf:
                for fp, content in data_files.items():
                    zf.writestr(fp, content)
            logger.info(f"Created MongoDB zip: {zip_path} ({zip_path.stat().st_size} bytes)")

        # 2. Write conversion_report.json
        report = output.get("conversion_report") or output.get("complexity_estimates", {})
        if not report:
            report = {
                "project_name": project_name,
                "total_classes": output.get("total_classes", 0),
                "total_methods": output.get("total_methods", 0),
                "java_files": len(java_sources),
                "test_files": len(test_files),
                "config_files": len(config_files_map),
                "status": output.get("status", "completed"),
            }
        report_path = run_output_dir / "conversion_report.json"
        report_path.write_text(json.dumps(report, indent=2, default=str))

        # 3. Write traceability_matrix.json
        trace = output.get("traceability_matrix") or output.get("traceability_entries", [])
        if not trace:
            type_map = output.get("type_map", {})
            if isinstance(type_map, dict):
                trace = [
                    {"smalltalk_type": k, "java_type": v.get("java_type", k), "confidence": v.get("confidence", 0)}
                    for k, v in type_map.items()
                    if isinstance(v, dict)
                ]
        trace_path = run_output_dir / "traceability_matrix.json"
        trace_path.write_text(json.dumps(trace, indent=2, default=str))

        # 4. Write migration_playbook.md
        playbook = output.get("migration_playbook", {})
        if isinstance(playbook, dict) and playbook:
            md_lines = [f"# {playbook.get('title', 'Migration Playbook')}\n"]
            for step in playbook.get("steps", []):
                md_lines.append(f"- {step}")
            playbook_content = "\n".join(md_lines)
        else:
            playbook_content = f"# Migration Playbook for {project_name}\n\n"
            playbook_content += "## Post-Conversion Steps\n\n"
            playbook_content += "1. Review conversion report for completeness\n"
            playbook_content += "2. Run JUnit tests: `mvn test`\n"
            playbook_content += "3. Review HITL escalations and resolve manually\n"
            playbook_content += "4. Validate semantic equivalence\n"
            playbook_content += "5. Run quality checks: `mvn checkstyle:check spotbugs:check`\n"
            playbook_content += "6. Deploy to staging environment\n"
        playbook_path = run_output_dir / "migration_playbook.md"
        playbook_path.write_text(playbook_content)

        # 5. Write run_log.json (the full result)
        log_path = run_output_dir / "run_log.json"
        log_path.write_text(json.dumps(result, indent=2, default=str))

        # 6. Extract source_analysis.json from analyzer agent output
        source_analysis = _find_in_agent_results(output, ["source_analysis", "ast", "class_hierarchy", "classes"])
        if source_analysis:
            sa_path = run_output_dir / "source_analysis.json"
            sa_path.write_text(json.dumps(source_analysis, indent=2, default=str))

        # 7. Extract type_mapping.json from type inference agent output
        type_mapping = _find_in_agent_results(output, ["type_map", "type_mapping", "type_mappings", "type_inference"])
        if type_mapping:
            tm_path = run_output_dir / "type_mapping.json"
            tm_path.write_text(json.dumps(type_mapping, indent=2, default=str))

        # 8. Extract validation_results.json from validation agent output
        validation_results = _find_in_agent_results(output, ["validation_result", "validation_results", "validation"])
        if validation_results:
            vr_path = run_output_dir / "validation_results.json"
            vr_path.write_text(json.dumps(validation_results, indent=2, default=str))

        # 9. Extract final_assessment.json from validation/delivery agent output
        assessment = _find_in_agent_results(output, ["final_assessment", "assessment", "delivery_package"])
        if assessment:
            fa_path = run_output_dir / "final_assessment.json"
            fa_path.write_text(json.dumps(assessment, indent=2, default=str))

        logger.info(f"Extracted output artifacts to {run_output_dir}")

    except Exception as exc:
        logger.error(f"Failed to extract output artifacts: {exc}", exc_info=True)


@payment_api.get("/api/conversion/outputs/{run_id}")
async def list_outputs(run_id: str):
    """List available output files for a completed conversion run."""
    run_dir = OUTPUT_DIR / run_id
    if not run_dir.exists():
        return JSONResponse(status_code=404, content={"error": f"Run not found: {run_id}"})

    files = []
    icon_map = {
        ".zip": "archive", ".jar": "package", ".html": "file-text",
        ".json": "file-json", ".md": "book-open", ".txt": "file-code",
    }
    desc_map = {
        "conversion_report.json": "Detailed conversion report with per-class confidence scores and statistics",
        "traceability_matrix.json": "Bidirectional mapping of every Smalltalk element to its Java equivalent",
        "migration_playbook.md": "Step-by-step post-conversion guide: review TODOs, run tests, deploy",
        "run_log.json": "Complete execution log with agent decisions and timing data",
        "result.json": "Raw orchestration result with all agent outputs",
        "source_analysis.json": "Smalltalk source analysis: AST, class hierarchy, dependency graphs, dynamic features",
        "type_mapping.json": "Type inference results: Smalltalk to Java type mappings with confidence scores",
        "validation_results.json": "Validation results: compilation, semantic equivalence, and quality checks",
        "final_assessment.json": "Final assessment: conversion decision, rationale, and supporting metrics",
    }

    for f in sorted(run_dir.iterdir()):
        if f.is_file():
            ext = f.suffix.lower()
            name = f.name
            desc = desc_map.get(name, "")
            if not desc and ext == ".zip":
                if "react" in name.lower():
                    desc = "Complete React TypeScript project with components, hooks, routing, and tests"
                elif "mongodb" in name.lower():
                    desc = "MongoDB migration package: document schemas, Spring Data repositories, and ETL scripts"
                else:
                    desc = "Complete Maven project with all converted Java source and configuration"
            files.append({
                "name": name,
                "size": f.stat().st_size,
                "sizeFormatted": _format_size(f.stat().st_size),
                "icon": icon_map.get(ext, "file-code"),
                "description": desc,
                "downloadUrl": f"/api/conversion/outputs/{run_id}/{name}",
            })

    return {"run_id": run_id, "files": files}


def _format_size(size_bytes: int) -> str:
    if size_bytes < 1024:
        return f"{size_bytes} B"
    elif size_bytes < 1024 * 1024:
        return f"{size_bytes / 1024:.1f} KB"
    else:
        return f"{size_bytes / (1024 * 1024):.1f} MB"


@payment_api.get("/api/conversion/outputs/{run_id}/{filename}")
async def download_output(run_id: str, filename: str):
    """Download a specific output artifact from a completed conversion run."""
    file_path = OUTPUT_DIR / run_id / filename
    if not file_path.exists():
        return JSONResponse(status_code=404, content={"error": f"File not found: {filename}", "run_id": run_id})
    return FileResponse(str(file_path), filename=filename)


@payment_api.get("/api/conversion/results/{run_id}/{result_type}")
async def get_conversion_result(run_id: str, result_type: str):
    """Get parsed conversion result data for dashboard display.
    
    result_type can be: source_analysis, type_mapping, validation_results, 
    final_assessment, conversion_report, traceability_matrix
    """
    run_dir = OUTPUT_DIR / run_id
    if not run_dir.exists():
        return JSONResponse(status_code=404, content={"error": f"Run not found: {run_id}"})

    file_map = {
        "source_analysis": "source_analysis.json",
        "type_mapping": "type_mapping.json",
        "validation_results": "validation_results.json",
        "final_assessment": "final_assessment.json",
        "conversion_report": "conversion_report.json",
        "traceability_matrix": "traceability_matrix.json",
    }

    filename = file_map.get(result_type)
    if not filename:
        return JSONResponse(status_code=400, content={"error": f"Unknown result type: {result_type}"})

    file_path = run_dir / filename
    if not file_path.exists():
        result_path = run_dir / "result.json"
        if result_path.exists():
            try:
                result_data = json.loads(result_path.read_text())
                output = result_data.get("output", result_data) if isinstance(result_data, dict) else result_data
                key_map = {
                    "source_analysis": ["source_analysis", "ast", "class_hierarchy", "classes"],
                    "type_mapping": ["type_map", "type_mapping", "type_mappings", "type_inference"],
                    "validation_results": ["validation_result", "validation_results", "validation"],
                    "final_assessment": ["final_assessment", "assessment", "delivery_package"],
                    "conversion_report": ["conversion_report", "complexity_estimates"],
                    "traceability_matrix": ["traceability_matrix", "traceability_entries"],
                }
                found = _find_in_agent_results(output, key_map.get(result_type, []))
                if found:
                    return {"run_id": run_id, "result_type": result_type, "data": found}
            except Exception:
                pass
        return JSONResponse(status_code=404, content={"error": f"Result not available: {result_type}", "run_id": run_id})

    try:
        data = json.loads(file_path.read_text())
        return {"run_id": run_id, "result_type": result_type, "data": data}
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": f"Failed to read result: {str(e)}"})


@payment_api.get("/api/agent-status/stream")
async def agent_status_stream(request: Request):
    """
    SSE endpoint for real-time agent status monitoring.
    
    Configuration:
    - HEALTH_CHECK_POLLING_ENABLED: Enable/disable health check polling (default: true)
    - HEALTH_CHECK_POLLING_INTERVAL: Interval in seconds between polls (default: 10)
    """
    
    async def event_generator():
        # Check if health check polling is enabled
        if not HEALTH_CHECK_POLLING_ENABLED:
            # Send a single status message indicating polling is disabled
            yield {
                "event": "agent_status",
                "data": json.dumps({
                    "polling_disabled": True,
                    "message": "Health check polling is disabled. Set HEALTH_CHECK_POLLING_ENABLED=true to enable.",
                    "timestamp": datetime.utcnow().isoformat() + "Z"
                })
            }
            return
        
        # Define all agents to monitor - dynamically from schema if available
        agent_configs = {}
        
        # Add super agent - use the actual super agent name from config
        if USE_DYNAMIC_ORCHESTRATOR and hasattr(orch, 'config'):
            super_agent_id = orch.config.superAgent.id  # Use ID from schema
            agent_configs[super_agent_id] = {"port": SERVICE_PORT, "name": orch.config.superAgent.name}
        else:
            agent_configs["super_agent"] = {"port": SERVICE_PORT, "name": SUPER_AGENT_NAME}
        
        # Add sub-agents dynamically from schema or config
        if USE_DYNAMIC_ORCHESTRATOR and hasattr(orch, 'config'):
            for sub_agent in orch.config.subAgents:
                # Extract port from URL (e.g., http://localhost:5002/rpc -> 5002)
                import re
                port_match = re.search(r':(\d+)', sub_agent.endpoint.url)
                port = int(port_match.group(1)) if port_match else 5000
                
                # Use the actual agent ID from schema (keep underscores)
                agent_configs[sub_agent.id] = {
                    "port": port,
                    "name": sub_agent.name
                }
        else:
            # Legacy: use SUB_AGENTS from config
            for i, agent in enumerate(SUB_AGENTS):
                agent_configs[f"agent_{i}"] = {
                    "port": agent.get("port", 7001 + i),
                    "name": agent["name"]
                }
        
        # Log polling configuration at start
        logger.info(f"🔄 Starting agent status polling (interval: {HEALTH_CHECK_POLLING_INTERVAL}s, agents: {len(agent_configs)})")
        
        while True:
            # Check if client disconnected
            if await request.is_disconnected():
                logger.debug("Client disconnected from agent status stream")
                break
                
            # Check status of all agents using the proper health check API
            statuses = {}
            
            # Use the workflow builder's health_check_all_agents which handles authentication
            if USE_DYNAMIC_ORCHESTRATOR and hasattr(orch, 'workflow_builder'):
                try:
                    health_results = await orch.workflow_builder.health_check_all_agents()
                    
                    # Convert health results to dashboard format
                    for agent_id, health_data in health_results.items():
                        agent_name = health_data.get("agent", "unknown")
                        status_value = health_data.get("status", "unknown")
                        
                        # Map health statuses to dashboard statuses
                        if status_value == "healthy":
                            dashboard_status = "healthy"
                        elif status_value == "degraded":
                            dashboard_status = "error"
                        else:
                            dashboard_status = "down"
                        
                        statuses[agent_id] = {
                            "status": dashboard_status,
                            "name": agent_name,
                            "latency": health_data.get("response", {}).get("latency_ms") if dashboard_status == "healthy" else None,
                            "error": health_data.get("error"),
                            "timestamp": datetime.utcnow().isoformat() + "Z"
                        }
                except Exception as e:
                    logger.error(f"Error checking agent health: {e}")
                    # Fallback: mark all as down
                    for agent_id, config in agent_configs.items():
                        statuses[agent_id] = {
                            "status": "down",
                            "name": config["name"],
                            "error": f"Health check failed: {str(e)}",
                            "timestamp": datetime.utcnow().isoformat() + "Z"
                        }
            else:
                # Legacy mode: check localhost ports
                async with httpx.AsyncClient(timeout=10.0) as client:
                    for agent_id, config in agent_configs.items():
                        port = config["port"]
                        try:
                            start_time = asyncio.get_event_loop().time()
                            resp = await client.post(
                                f"http://127.0.0.1:{port}/rpc",
                                json={"jsonrpc":"2.0","method":"health.check","id":"monitor"}
                            )
                            latency = (asyncio.get_event_loop().time() - start_time) * 1000
                            
                            if resp.status_code == 200:
                                result = resp.json()
                                agent_name = result.get("result", {}).get("name", config["name"])
                                statuses[agent_id] = {
                                    "status": "healthy",
                                    "name": agent_name,
                                    "port": port,
                                    "latency": round(latency, 2),
                                    "timestamp": datetime.utcnow().isoformat() + "Z"
                                }
                            else:
                                statuses[agent_id] = {
                                    "status": "error",
                                    "name": config["name"],
                                    "port": port,
                                    "error": f"HTTP {resp.status_code}",
                                    "timestamp": datetime.utcnow().isoformat() + "Z"
                                }
                        except Exception as e:
                            statuses[agent_id] = {
                                "status": "down",
                                "name": config["name"],
                                "port": port,
                                "error": str(e),
                                "timestamp": datetime.utcnow().isoformat() + "Z"
                            }
            
            # Stream the data
            yield {
                "event": "agent_status",
                "data": json.dumps(statuses)
            }
            
            # Use configurable polling interval (default: 10 seconds)
            await asyncio.sleep(HEALTH_CHECK_POLLING_INTERVAL)
    
    return EventSourceResponse(event_generator())

@payment_api.get("/api/orchestration-status/stream")
async def orchestration_status_stream(request: Request):
    """SSE endpoint for real-time orchestration progress tracking"""
    
    async def orchestration_event_generator():
        while True:
            # Check if client disconnected
            if await request.is_disconnected():
                break
            
            # Get current orchestration status
            status = orchestration_tracker.get_status()
            
            # Stream the orchestration status
            yield {
                "event": "orchestration_status",
                "data": json.dumps(status)
            }
            
            # Update every 10ms for real-time updates during orchestration
            await asyncio.sleep(0.01)
    
    return EventSourceResponse(orchestration_event_generator())

@payment_api.get("/api/metrics")
async def get_metrics():
    """
    Get aggregated metrics for all agents (JSON format).
    
    Returns metrics including:
    - Orchestration execution counts and durations
    - Agent execution counts and durations
    - Parallel group execution metrics
    - Sub-agent health status
    """
    collector = get_metrics_collector()
    if collector:
        metrics_data = collector.get_metrics_json()
        metrics_data["total_agents"] = len(SUB_AGENTS) + 1
        return metrics_data
    else:
        return {
            "total_agents": len(SUB_AGENTS) + 1,
            "timestamp": datetime.utcnow().isoformat() + "Z",
            "message": "Metrics collector not initialized"
        }


@payment_api.get("/metrics", response_class=PlainTextResponse)
async def get_prometheus_metrics():
    """
    Get metrics in Prometheus exposition format.
    
    This endpoint is compatible with Prometheus scraping.
    Configure your prometheus.yml to scrape:
    
        - job_name: 'phtn-super-agent'
          static_configs:
            - targets: ['localhost:5001']
          metrics_path: '/metrics'
    """
    collector = get_metrics_collector()
    if collector:
        return collector.get_metrics_prometheus()
    else:
        # Return minimal valid Prometheus format
        return f"""# PHTN.AI Super-Agent Framework Metrics
# Metrics collector not initialized
# Generated at {datetime.utcnow().isoformat()}

phtn_super_agent_info{{version="1.0.0"}} 1
"""


@payment_api.get("/api/concurrency")
async def get_concurrency_metrics():
    """
    Get concurrency metrics for high-volume request handling.
    
    Returns:
    - Active orchestrations
    - Active agent calls
    - Queue depth
    - Connection pool stats
    - Rate limiter status
    
    Useful for:
    - Monitoring system load
    - Auto-scaling decisions
    - Debugging concurrency issues
    """
    if high_volume_handler:
        return {
            "status": "success",
            "timestamp": datetime.utcnow().isoformat() + "Z",
            "metrics": high_volume_handler.get_metrics(),
            "config": {
                "max_concurrent_orchestrations": MAX_CONCURRENT_ORCHESTRATIONS,
                "max_concurrent_agent_calls": MAX_CONCURRENT_AGENT_CALLS,
                "max_connections_per_agent": MAX_CONNECTIONS_PER_AGENT,
                "connection_keepalive": CONNECTION_KEEPALIVE
            }
        }
    else:
        return {
            "status": "warning",
            "timestamp": datetime.utcnow().isoformat() + "Z",
            "message": "High-volume handler not initialized",
            "config": {
                "max_concurrent_orchestrations": MAX_CONCURRENT_ORCHESTRATIONS,
                "max_concurrent_agent_calls": MAX_CONCURRENT_AGENT_CALLS
            }
        }


@payment_api.get("/health")
async def health():
    """
    General health for platforms that probe GET /health.
    Finer checks: /health/live (liveness), /health/ready (readiness).
    """
    return {
        "status": "healthy",
        "agent": "payment_agent",
        "pci_compliant": True,
        "@timestamp": datetime.utcnow().isoformat(),
    }


@payment_api.get("/health/live")
async def health_live():
    """
    Liveness probe for Kubernetes.
    
    Returns 200 if the application is running.
    Used by Kubernetes to determine if pod should be restarted.
    """
    return {"status": "alive", "timestamp": datetime.utcnow().isoformat() + "Z"}


@payment_api.get("/health/ready")
async def health_ready():
    """
    Readiness probe for Kubernetes.
    
    Returns 200 if the application is ready to handle requests.
    Checks:
    - Orchestrator is initialized
    - High-volume handler is ready
    - Concurrency limits not exceeded
    - Dashboard is available (if built)
    """
    ready = True
    checks = []
    
    # Check orchestrator
    if orch:
        checks.append({"check": "orchestrator", "status": "ready"})
    else:
        checks.append({"check": "orchestrator", "status": "not_ready"})
        ready = False
    
    # Check high-volume handler
    if high_volume_handler:
        concurrency_metrics = high_volume_handler.get_metrics()
        active = concurrency_metrics.get("concurrency", {}).get("active_orchestrations", 0)
        max_orch = concurrency_metrics.get("concurrency", {}).get("max_concurrent_orchestrations", MAX_CONCURRENT_ORCHESTRATIONS)
        
        # Not ready if at 90% capacity
        if active >= max_orch * 0.9:
            checks.append({
                "check": "concurrency", 
                "status": "at_capacity",
                "active": active,
                "max": max_orch
            })
            ready = False
        else:
            checks.append({
                "check": "concurrency", 
                "status": "ready",
                "active": active,
                "max": max_orch
            })
    else:
        checks.append({"check": "high_volume_handler", "status": "not_initialized"})
    
    # Check dashboard availability
    dashboard_path = Path(__file__).parent / "dashboard" / "build"
    if dashboard_path.exists() and (dashboard_path / "index.html").exists():
        checks.append({"check": "dashboard", "status": "available", "path": str(dashboard_path)})
    else:
        checks.append({"check": "dashboard", "status": "not_available", "note": "Dashboard not built or not found"})
        # Dashboard not being available doesn't make the app not ready

    if ready:
        return {
            "status": "ready",
            "timestamp": datetime.utcnow().isoformat() + "Z",
            "checks": checks
        }
    else:
        return JSONResponse(
            status_code=503,
            content={
                "status": "not_ready",
                "timestamp": datetime.utcnow().isoformat() + "Z",
                "checks": checks
            }
        )

@payment_api.get("/api/orchestration/config")
async def get_orchestration_config():
    """Get orchestration configuration details"""
    if USE_DYNAMIC_ORCHESTRATOR and hasattr(orch, 'get_config_summary'):
        try:
            return {
                "status": "success",
                "orchestrator_type": "dynamic",
                "config": orch.get_config_summary(),
                "sub_agents": orch.get_sub_agents(),
                "workflow": orch.get_workflow_info()
            }
        except Exception as e:
            return {
                "status": "error",
                "orchestrator_type": "dynamic",
                "error": str(e)
            }
    else:
        # Legacy orchestrator
        return {
            "status": "success",
            "orchestrator_type": "legacy",
            "config": {
                "super_agent": SUPER_AGENT_NAME,
                "port": SERVICE_PORT,
                "sub_agents": [agent["name"] for agent in SUB_AGENTS],
                "notification_agent": NOTIFICATION_AGENT["name"]
            }
        }

@payment_api.get("/api/orchestration/workflow")
async def get_workflow_visualization():
    """Get workflow visualization data for UI"""
    if USE_DYNAMIC_ORCHESTRATOR and hasattr(orch, 'config'):
        try:
            workflow = orch.config.workflow
            return {
                "status": "success",
                "workflow": {
                    "nodes": [
                        {
                            "id": node.id,
                            "name": node.name,
                            "type": node.type,
                            "agentId": node.agentId,
                            "metadata": node.metadata
                        }
                        for node in workflow.nodes
                    ],
                    "edges": [
                        {
                            "id": edge.id,
                            "source": edge.source,
                            "target": edge.target,
                            "label": edge.label,
                            "metadata": edge.metadata
                        }
                        for edge in workflow.edges
                    ],
                    "startNode": workflow.startNode,
                    "endNode": workflow.endNode
                }
            }
        except Exception as e:
            return {"status": "error", "error": str(e)}
    else:
        # Return legacy workflow structure
        return {
            "status": "success",
            "workflow": {
                "nodes": [
                    {"id": f"agent_{i}", "name": agent["name"], "type": "AGENT"}
                    for i, agent in enumerate(SUB_AGENTS)
                ],
                "edges": [
                    {"source": f"agent_{i}", "target": f"agent_{i+1}"}
                    for i in range(len(SUB_AGENTS) - 1)
                ]
            }
        }

@payment_api.get("/api/sub-agents/health")
async def get_sub_agents_health():
    """
    Get health status of all configured sub-agents.
    
    Uses the healthCheck configuration from PHTN-SCHEMA.json for each sub-agent.
    """
    if USE_DYNAMIC_ORCHESTRATOR and hasattr(orch, 'workflow_builder'):
        try:
            # Use the A2A client factory to check all agents
            health_results = await orch.workflow_builder.health_check_all_agents()
            
            return {
                "status": "success",
                "timestamp": datetime.utcnow().isoformat(),
                "agents": health_results,
                "summary": {
                    "total": len(health_results),
                    "healthy": sum(1 for r in health_results.values() if r.get("status") == "healthy"),
                    "unhealthy": sum(1 for r in health_results.values() if r.get("status") == "unhealthy"),
                    "degraded": sum(1 for r in health_results.values() if r.get("status") == "degraded"),
                    "unknown": sum(1 for r in health_results.values() if r.get("status") == "unknown")
                }
            }
        except Exception as e:
            logger.error(f"Failed to check sub-agent health: {e}")
            return {"status": "error", "error": str(e)}
    else:
        # Fallback for legacy mode
        import httpx
        health_results = {}
        
        for agent in SUB_AGENTS:
            agent_url = agent.get("url", "")
            try:
                async with httpx.AsyncClient(timeout=5.0) as client:
                    r = await client.get(f"{agent_url}/health")
                    health_results[agent["name"]] = {
                        "status": "healthy" if r.status_code == 200 else "unhealthy",
                        "agent": agent["name"],
                        "endpoint": f"{agent_url}/health"
                    }
            except Exception as e:
                health_results[agent["name"]] = {
                    "status": "unhealthy",
                    "agent": agent["name"],
                    "error": str(e)
                }
        
        return {
            "status": "success",
            "timestamp": datetime.utcnow().isoformat(),
            "agents": health_results,
            "mode": "legacy"
        }


@payment_api.get("/api/sub-agents")
async def get_sub_agents_config():
    """
    Get configuration of all sub-agents from PHTN-SCHEMA.json.
    """
    if USE_DYNAMIC_ORCHESTRATOR and hasattr(orch, 'config'):
        try:
            sub_agents = []
            for agent in orch.config.subAgents:
                sub_agents.append({
                    "id": agent.id,
                    "name": agent.name,
                    "description": agent.description,
                    "type": agent.type,
                    "role": agent.role,
                    "capabilities": agent.capabilities,
                    "endpoint": {
                        "url": agent.endpoint.url,
                        "path": agent.endpoint.path,
                        "timeout": agent.endpoint.timeout
                    },
                    "authentication": {
                        "type": agent.authentication.type
                    },
                    "healthCheck": agent.healthCheck if hasattr(agent, 'healthCheck') else None
                })
            
            return {
                "status": "success",
                "total": len(sub_agents),
                "sub_agents": sub_agents
            }
        except Exception as e:
            return {"status": "error", "error": str(e)}
    else:
        # Legacy mode
        return {
            "status": "success",
            "total": len(SUB_AGENTS),
            "sub_agents": SUB_AGENTS,
            "mode": "legacy"
        }


# =============================================================================
# PRIORITY 1 PRODUCTION FEATURE ENDPOINTS
# =============================================================================

@payment_api.get("/api/circuit-breaker")
async def get_circuit_breaker_status():
    """
    Get circuit breaker status for all sub-agents.
    
    Returns:
        - State of each circuit (CLOSED/OPEN/HALF_OPEN)
        - Metrics (failures, successes, rejections)
        - Healthy/unhealthy agent lists
    """
    try:
        from core.circuit_breaker import get_circuit_breaker_manager
        
        manager = get_circuit_breaker_manager()
        if manager:
            return {
                "status": "success",
                "timestamp": datetime.utcnow().isoformat(),
                "circuit_breaker": manager.get_all_status()
            }
        else:
            return {
                "status": "success",
                "message": "Circuit breaker not initialized",
                "circuit_breaker": {"enabled": False}
            }
    except Exception as e:
        logger.error(f"Error getting circuit breaker status: {e}")
        return {"status": "error", "error": str(e)}


@payment_api.post("/api/circuit-breaker/reset/{agent_id}")
async def reset_circuit_breaker(agent_id: str):
    """
    Manually reset a circuit breaker for an agent.
    
    Use this to recover an agent marked as unhealthy.
    """
    try:
        from core.circuit_breaker import get_circuit_breaker_manager
        
        manager = get_circuit_breaker_manager()
        if manager:
            manager.reset_agent(agent_id)
            return {
                "status": "success",
                "message": f"Circuit breaker reset for agent: {agent_id}",
                "timestamp": datetime.utcnow().isoformat()
            }
        else:
            return {"status": "error", "message": "Circuit breaker not initialized"}
    except Exception as e:
        logger.error(f"Error resetting circuit breaker: {e}")
        return {"status": "error", "error": str(e)}


@payment_api.post("/api/circuit-breaker/reset-all")
async def reset_all_circuit_breakers():
    """Reset all circuit breakers."""
    try:
        from core.circuit_breaker import get_circuit_breaker_manager
        
        manager = get_circuit_breaker_manager()
        if manager:
            manager.reset_all()
            return {
                "status": "success",
                "message": "All circuit breakers reset",
                "timestamp": datetime.utcnow().isoformat()
            }
        else:
            return {"status": "error", "message": "Circuit breaker not initialized"}
    except Exception as e:
        logger.error(f"Error resetting circuit breakers: {e}")
        return {"status": "error", "error": str(e)}


@payment_api.get("/api/schema-validation")
async def get_schema_validation_metrics():
    """
    Get schema validation metrics.
    
    Returns:
        - Total validations (input/output)
        - Success/failure rates
        - Schema drift detection results
        - Per-agent validation stats
    """
    try:
        from core.schema_validator import get_schema_validator
        
        validator = get_schema_validator()
        metrics = validator.get_metrics()
        
        return {
            "status": "success",
            "timestamp": datetime.utcnow().isoformat(),
            "validation_metrics": metrics.to_dict()
        }
    except Exception as e:
        logger.error(f"Error getting validation metrics: {e}")
        return {"status": "error", "error": str(e)}


@payment_api.get("/api/budget")
async def get_budget_status():
    """
    Get current budget usage and limits.
    
    Returns:
        - Current token/cost usage
        - Per-request, hourly, and daily limits
        - Remaining budget
        - Recent budget alerts
    """
    try:
        from core.budget_enforcer import get_budget_enforcer
        
        enforcer = get_budget_enforcer()
        
        return {
            "status": "success",
            "timestamp": datetime.utcnow().isoformat(),
            "budget": enforcer.get_current_usage(),
            "remaining": enforcer.estimate_remaining_budget()
        }
    except Exception as e:
        logger.error(f"Error getting budget status: {e}")
        return {"status": "error", "error": str(e)}


@payment_api.get("/api/production-features")
async def get_production_features_status():
    """
    Get status of all Priority 1 production features.
    
    Returns combined status of:
    - Circuit Breaker
    - Schema Validation
    - Budget Enforcement
    """
    try:
        from core.circuit_breaker import get_circuit_breaker_manager
        from core.schema_validator import get_schema_validator
        from core.budget_enforcer import get_budget_enforcer
        
        # Circuit Breaker
        cb_manager = get_circuit_breaker_manager()
        cb_status = cb_manager.get_all_status() if cb_manager else {"enabled": False}
        
        # Schema Validator
        validator = get_schema_validator()
        validation_metrics = validator.get_metrics().to_dict()
        
        # Budget Enforcer
        budget_enforcer = get_budget_enforcer()
        budget_status = budget_enforcer.get_current_usage()
        budget_remaining = budget_enforcer.estimate_remaining_budget()
        
        return {
            "status": "success",
            "timestamp": datetime.utcnow().isoformat(),
            "features": {
                "circuit_breaker": {
                    "enabled": cb_status.get("total_agents", 0) > 0,
                    "healthy_agents": cb_status.get("healthy_agents", 0),
                    "unhealthy_agents": cb_status.get("unhealthy_agents", 0),
                    "half_open_agents": cb_status.get("half_open_agents", 0)
                },
                "schema_validation": {
                    "enabled": True,
                    "total_validations": validation_metrics.get("total_validations", 0),
                    "success_rate": validation_metrics.get("success_rate", 1.0),
                    "schema_mismatches": validation_metrics.get("schema_mismatches", 0)
                },
                "budget_enforcement": {
                    "enabled": budget_status.get("enabled", False),
                    "hourly_remaining_tokens": budget_remaining.get("hourly_remaining", {}).get("tokens", 0),
                    "daily_remaining_cost": budget_remaining.get("daily_remaining", {}).get("cost", 0),
                    "active_requests": budget_status.get("active_requests", 0)
                }
            }
        }
    except Exception as e:
        logger.error(f"Error getting production features status: {e}")
        return {"status": "error", "error": str(e)}


# =============================================================================
# Priority 2 API Endpoints
# =============================================================================

@payment_api.get("/api/orchestration-controller")
async def get_orchestration_controller_status():
    """
    Get status of Priority 2 Orchestration Controller.
    
    Returns:
    - Kill Switch status (timeout monitoring)
    - Degradation controller status
    - Step budget status
    - Metrics
    """
    try:
        from core.orchestration_controller import get_orchestration_controller
        
        controller = get_orchestration_controller()
        
        return {
            "status": "success",
            "timestamp": datetime.utcnow().isoformat(),
            "kill_switch": {
                "enabled": True,
                "timeout_seconds": controller.kill_switch.timeout_seconds,
                "active_orchestrations": len(controller.kill_switch._contexts)
            },
            "degradation": {
                "enabled": controller.degradation.config.enabled,
                "tier2_threshold_percent": controller.degradation.config.tier2_threshold_percent,
                "tier3_threshold_percent": controller.degradation.config.tier3_threshold_percent,
                "critical_agents": list(controller.degradation.config.critical_agents)
            },
            "step_budget": {
                "max_steps": controller.step_budget.max_steps,
                "warning_threshold": controller.step_budget.warning_threshold
            },
            "metrics": controller.get_metrics()
        }
    except Exception as e:
        logger.error(f"Error getting orchestration controller status: {e}")
        return {"status": "error", "error": str(e)}


@payment_api.get("/api/orchestration-controller/active")
async def get_active_orchestrations():
    """
    Get all active orchestration executions.
    
    Useful for monitoring running orchestrations and their progress.
    """
    try:
        from core.orchestration_controller import get_orchestration_controller
        
        controller = get_orchestration_controller()
        
        active = []
        for exec_id, context in controller.kill_switch._contexts.items():
            active.append({
                "execution_id": exec_id,
                "workflow_id": context.workflow_id,
                "state": context.state.value,
                "elapsed_seconds": round(context.elapsed_seconds(), 2),
                "remaining_seconds": round(context.remaining_seconds(), 2),
                "current_step": context.current_step,
                "max_steps": context.max_steps,
                "completed_agents": len(context.completed_agents),
                "running_agents": list(context.running_agents),
                "failed_agents": list(context.failed_agents.keys()),
                "current_tier": context.current_tier.name
            })
        
        return {
            "status": "success",
            "timestamp": datetime.utcnow().isoformat(),
            "count": len(active),
            "orchestrations": active
        }
    except Exception as e:
        logger.error(f"Error getting active orchestrations: {e}")
        return {"status": "error", "error": str(e)}


@payment_api.post("/api/orchestration-controller/kill/{execution_id}")
async def trigger_kill_switch(execution_id: str, reason: str = "Manual kill triggered"):
    """
    Manually trigger the kill switch for an orchestration.
    
    This will:
    - Cancel all running agents
    - Preserve partial results
    - Mark orchestration as cancelled
    """
    try:
        from core.orchestration_controller import get_orchestration_controller
        
        controller = get_orchestration_controller()
        context = await controller.kill_switch.trigger_kill_switch(execution_id, reason)
        
        if context:
            return {
                "status": "success",
                "message": f"Kill switch triggered for {execution_id}",
                "final_state": context.to_dict()
            }
        else:
            return {
                "status": "error",
                "error": f"Orchestration {execution_id} not found"
            }
    except Exception as e:
        logger.error(f"Error triggering kill switch: {e}")
        return {"status": "error", "error": str(e)}


@payment_api.get("/api/priority2-features")
async def get_priority2_features_status():
    """
    Get status of all Priority 2 features.
    
    Returns combined status of:
    - Global Task Timeout Kill Switch
    - Tiered Response Degradation
    - Step Budget Enforcement
    """
    try:
        from core.orchestration_controller import get_orchestration_controller
        
        controller = get_orchestration_controller()
        metrics = controller.get_metrics()
        
        return {
            "status": "success",
            "timestamp": datetime.utcnow().isoformat(),
            "features": {
                "kill_switch": {
                    "enabled": True,
                    "description": "Hard stop orchestration after global timeout",
                    "timeout_seconds": controller.kill_switch.timeout_seconds,
                    "total_timeouts": metrics.get("timeouts", 0),
                    "timeout_rate_percent": metrics.get("timeout_rate", 0)
                },
                "degradation": {
                    "enabled": controller.degradation.config.enabled,
                    "description": "Tiered response based on agent availability",
                    "tiers": {
                        "tier1": "All agents → Full response",
                        "tier2": "Critical agents only → Partial response",
                        "tier3": "Super-agent only → Degraded response"
                    },
                    "degraded_responses": metrics.get("degraded_responses", 0),
                    "degradation_rate_percent": metrics.get("degradation_rate", 0)
                },
                "step_budget": {
                    "enabled": True,
                    "description": "Max agent invocations per workflow",
                    "max_steps": controller.step_budget.max_steps,
                    "exceeded_count": metrics.get("step_budget_exceeded", 0)
                }
            },
            "summary": {
                "total_orchestrations": metrics.get("total_orchestrations", 0),
                "healthy_completion_rate": round(
                    100 - metrics.get("timeout_rate", 0) - metrics.get("degradation_rate", 0), 2
                )
            }
        }
    except Exception as e:
        logger.error(f"Error getting Priority 2 features status: {e}")
        return {"status": "error", "error": str(e)}


# =============================================================================
# Phase 3: Human-in-the-Loop (HITL) API Endpoints
# =============================================================================

@payment_api.get("/api/hitl/pending")
async def get_pending_approvals():
    """
    Get all pending HITL approval requests.
    
    Proxies to the HITL agent if configured, otherwise returns empty list.
    This endpoint is used by the dashboard to show pending approvals.
    """
    try:
        # Find the HITL agent in configuration
        hitl_agent = None
        if USE_DYNAMIC_ORCHESTRATOR and hasattr(orch, 'config'):
            for agent in orch.config.subAgents:
                if agent.type == "HUMAN_IN_THE_LOOP":
                    hitl_agent = agent
                    break
        
        if not hitl_agent:
            return {
                "status": "success",
                "pending": [],
                "message": "No HITL agent configured in this orchestration"
            }
        
        # Call the HITL agent's pending approvals endpoint
        hitl_url = hitl_agent.endpoint.url
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.get(f"{hitl_url}/api/approvals/pending")
            
            if response.status_code == 200:
                pending_data = response.json()
                return {
                    "status": "success",
                    "pending": pending_data.get("pending", pending_data),
                    "hitl_agent": hitl_agent.name,
                    "hitl_url": hitl_url
                }
            else:
                logger.warning(f"HITL agent returned status {response.status_code}")
                return {
                    "status": "warning",
                    "pending": [],
                    "message": f"HITL agent returned status {response.status_code}"
                }
                
    except httpx.ConnectError:
        logger.warning("Cannot connect to HITL agent for pending approvals")
        return {
            "status": "warning",
            "pending": [],
            "message": "HITL agent is not reachable"
        }
    except Exception as e:
        logger.error(f"Error getting pending approvals: {e}")
        return {"status": "error", "error": str(e), "pending": []}


@payment_api.post("/api/hitl/decision/{request_id}")
async def submit_hitl_decision(
    request_id: str,
    request: Request
):
    """
    Submit a decision for a pending HITL approval request.
    
    Body:
    {
        "decision": "APPROVED" | "REJECTED" | "NEEDS_REVIEW",
        "approver": {
            "id": "user-123",
            "name": "John Doe",
            "email": "john@example.com",
            "role": "team_lead"
        },
        "comments": "Optional comment",
        "conditions": []  # Optional conditions
    }
    """
    try:
        body = await request.json()
        
        # Find the HITL agent in configuration
        hitl_agent = None
        if USE_DYNAMIC_ORCHESTRATOR and hasattr(orch, 'config'):
            for agent in orch.config.subAgents:
                if agent.type == "HUMAN_IN_THE_LOOP":
                    hitl_agent = agent
                    break
        
        if not hitl_agent:
            return {
                "status": "error",
                "error": "No HITL agent configured in this orchestration"
            }
        
        # Call the HITL agent's decision endpoint
        hitl_url = hitl_agent.endpoint.url
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.post(
                f"{hitl_url}/api/approvals/{request_id}/decision",
                json=body
            )
            
            if response.status_code == 200:
                result = response.json()
                logger.info(f"✅ HITL decision submitted: {request_id} -> {body.get('decision')}")
                return {
                    "status": "success",
                    "message": f"Decision '{body.get('decision')}' submitted for request {request_id}",
                    "result": result
                }
            else:
                error_text = response.text
                logger.error(f"HITL agent returned error: {error_text}")
                return {
                    "status": "error",
                    "error": f"HITL agent error: {error_text}"
                }
                
    except httpx.ConnectError:
        logger.error("Cannot connect to HITL agent for decision submission")
        return {
            "status": "error",
            "error": "HITL agent is not reachable"
        }
    except Exception as e:
        logger.error(f"Error submitting HITL decision: {e}")
        return {"status": "error", "error": str(e)}


@payment_api.get("/api/hitl/config")
async def get_hitl_config():
    """
    Get HITL configuration from the schema.
    
    Returns the humanInTheLoop configuration from superAgent.configuration
    and any HITL agent configurations.
    """
    try:
        if not USE_DYNAMIC_ORCHESTRATOR or not hasattr(orch, 'config'):
            return {
                "status": "warning",
                "message": "Dynamic orchestrator not available",
                "hitl_enabled": False
            }
        
        # Get super-agent HITL config
        super_hitl_config = (orch.config.superAgent.configuration or {}).get("humanInTheLoop", {})
        
        # Find HITL agents
        hitl_agents = []
        for agent in orch.config.subAgents:
            if agent.type == "HUMAN_IN_THE_LOOP":
                hitl_agents.append({
                    "id": agent.id,
                    "name": agent.name,
                    "description": agent.description,
                    "endpoint": agent.endpoint.url,
                    "timeout_seconds": agent.endpoint.timeout // 1000,  # Convert ms to s
                    "hitl_config": (agent.configuration or {}).get("hitlConfig", {})
                })
        
        return {
            "status": "success",
            "hitl_enabled": super_hitl_config.get("enabled", False) or len(hitl_agents) > 0,
            "super_agent_config": super_hitl_config,
            "hitl_agents": hitl_agents,
            "total_hitl_agents": len(hitl_agents)
        }
        
    except Exception as e:
        logger.error(f"Error getting HITL config: {e}")
        return {"status": "error", "error": str(e)}


# =============================================================================
# HITL Workflow Checkpoint & Resume Endpoints (Webhook-based)
# =============================================================================

@payment_api.get("/api/hitl/checkpoints")
async def list_workflow_checkpoints():
    """
    List all pending workflow checkpoints (HITL approvals).
    
    This returns checkpoints stored in the state store (Redis or in-memory),
    which represent paused workflows waiting for human approval.
    """
    try:
        store = get_state_store()
        if not store:
            return {
                "status": "warning",
                "checkpoints": [],
                "message": "State store not initialized"
            }
        
        pending = await store.list_pending_approvals()
        
        return {
            "status": "success",
            "checkpoints": [
                {
                    "checkpoint_id": p.checkpoint_id,
                    "workflow_id": p.workflow_id,
                    "agent_name": p.agent_name,
                    "status": p.status,
                    "created_at": p.created_at,
                    "expires_at": p.expires_at,
                    "booking_summary": p.booking_summary,
                    "total_price": p.total_price,
                    "traveler": p.traveler,
                    "urgency": p.urgency
                }
                for p in pending
            ],
            "count": len(pending),
            "timestamp": datetime.utcnow().isoformat()
        }
    except Exception as e:
        logger.error(f"Error listing checkpoints: {e}")
        return {"status": "error", "error": str(e), "checkpoints": []}


@payment_api.get("/api/hitl/checkpoints/{checkpoint_id}")
async def get_checkpoint(checkpoint_id: str):
    """
    Get details of a specific workflow checkpoint.
    """
    try:
        store = get_state_store()
        if not store:
            return {"status": "error", "error": "State store not initialized"}
        
        checkpoint = await store.load_checkpoint(checkpoint_id)
        if not checkpoint:
            return {"status": "error", "error": f"Checkpoint {checkpoint_id} not found"}
        
        return {
            "status": "success",
            "checkpoint": checkpoint.to_dict(),
            "timestamp": datetime.utcnow().isoformat()
        }
    except Exception as e:
        logger.error(f"Error getting checkpoint: {e}")
        return {"status": "error", "error": str(e)}


@payment_api.post("/api/hitl/approve/{checkpoint_id}")
async def approve_workflow(checkpoint_id: str, request: Request):
    """
    Approve a pending workflow checkpoint.
    
    This is the main webhook endpoint called when a human approves a HITL request.
    It updates the checkpoint and resumes the workflow.
    
    Body:
    {
        "decision": "APPROVED" | "REJECTED",
        "approver": {
            "id": "user-123",
            "name": "John Doe",
            "email": "john@example.com"
        },
        "comments": "Optional comment"
    }
    """
    try:
        body = await request.json()
        decision = body.get("decision", "APPROVED")
        approver = body.get("approver", {"role": "human", "source": "api"})
        comments = body.get("comments", "")
        
        logger.info(f"🔔 Webhook received: {decision} for checkpoint {checkpoint_id}")
        
        # Update the checkpoint in state store
        checkpoint = await approve_checkpoint(
            checkpoint_id=checkpoint_id,
            decision=decision,
            approver=approver,
            comments=comments
        )
        
        if not checkpoint:
            return {
                "status": "error",
                "error": f"Checkpoint {checkpoint_id} not found or already processed"
            }
        
        logger.info(f"✅ Checkpoint updated: {checkpoint_id} -> {decision}")
        
        # If approved, we could resume the workflow here
        # For now, the workflow should poll or use callback
        # In a full implementation, we would:
        # 1. Load the workflow state from checkpoint.workflow_state
        # 2. Inject the approval result
        # 3. Resume the workflow from the next node
        
        return {
            "status": "success",
            "message": f"Workflow {decision.lower()} successfully",
            "checkpoint_id": checkpoint_id,
            "decision": decision,
            "approver": approver,
            "workflow_id": checkpoint.workflow_id,
            "timestamp": datetime.utcnow().isoformat()
        }
        
    except Exception as e:
        logger.error(f"Error in approval webhook: {e}")
        return {"status": "error", "error": str(e)}


@payment_api.post("/api/hitl/reject/{checkpoint_id}")
async def reject_workflow(checkpoint_id: str, request: Request):
    """
    Reject a pending workflow checkpoint.
    
    Convenience endpoint that wraps approve_workflow with decision=REJECTED.
    """
    try:
        body = await request.json() if request.headers.get("content-type") == "application/json" else {}
        body["decision"] = "REJECTED"
        
        # Create a mock request with the modified body
        class MockRequest:
            async def json(self):
                return body
        
        return await approve_workflow(checkpoint_id, MockRequest())
        
    except Exception as e:
        logger.error(f"Error in rejection webhook: {e}")
        return {"status": "error", "error": str(e)}


@payment_api.get("/api/hitl/state-store")
async def get_state_store_info():
    """
    Get information about the state store configuration.
    
    Useful for debugging and monitoring HITL workflow storage.
    """
    try:
        store = get_state_store()
        
        if not store:
            return {
                "status": "warning",
                "message": "State store not initialized",
                "type": None
            }
        
        store_type = type(store).__name__
        
        info = {
            "status": "success",
            "type": store_type,
            "timestamp": datetime.utcnow().isoformat()
        }
        
        # Add Redis-specific info if using Redis
        if store_type == "RedisStateStore":
            info.update({
                "redis_host": store.host,
                "redis_port": store.port,
                "redis_db": store.db,
                "connection_mode": store.connection_mode,
                "ssl_enabled": store.ssl_enabled,
                "key_prefix": store.key_prefix
            })
        
        return info
        
    except Exception as e:
        logger.error(f"Error getting state store info: {e}")
        return {"status": "error", "error": str(e)}


# =============================================================================
# Module Management API Endpoints
# =============================================================================
# Module-based conversion tracking for enterprise-scale strangler-fig migration.
# Modules represent logical units within the 70+ module Cincom Object Studio
# applications (Consumer + Small Business). Each module is tracked through
# waves (Pilot, Wave 1-3) with per-workstream progress.
# =============================================================================

_modules_store: Dict[str, Dict[str, Any]] = {}
_module_schema_loaded = False

def _load_modules_from_schema():
    global _modules_store, _module_schema_loaded
    if _module_schema_loaded:
        return
    try:
        schema_path = Path(__file__).parent / ".phtnai" / "PHTN-SCHEMA.json"
        if schema_path.exists():
            with open(schema_path) as f:
                schema_data = json.load(f)
            module_orch = schema_data.get("moduleOrchestration", {})
            for mod in module_orch.get("modules", []):
                _modules_store[mod["id"]] = mod
        _module_schema_loaded = True
    except Exception as e:
        logger.warning(f"Could not load modules from schema: {e}")

def _get_wave_config():
    try:
        schema_path = Path(__file__).parent / ".phtnai" / "PHTN-SCHEMA.json"
        if schema_path.exists():
            with open(schema_path) as f:
                schema_data = json.load(f)
            return schema_data.get("moduleOrchestration", {}).get("waveConfig", [])
    except Exception:
        pass
    return []

def _get_module_orchestration_config():
    try:
        schema_path = Path(__file__).parent / ".phtnai" / "PHTN-SCHEMA.json"
        if schema_path.exists():
            with open(schema_path) as f:
                schema_data = json.load(f)
            return schema_data.get("moduleOrchestration", {})
    except Exception:
        pass
    return {}


@payment_api.get("/api/modules")
async def list_modules(
    wave: Optional[str] = None,
    status: Optional[str] = None,
    application: Optional[str] = None,
    complexity: Optional[str] = None,
):
    _load_modules_from_schema()
    modules = list(_modules_store.values())
    if wave:
        modules = [m for m in modules if m.get("wave") == wave]
    if status:
        modules = [m for m in modules if m.get("status") == status]
    if application:
        modules = [m for m in modules if m.get("application") == application]
    if complexity:
        modules = [m for m in modules if m.get("complexity") == complexity]

    wave_config = _get_wave_config()
    wave_summary = {}
    for w in wave_config:
        wid = w["id"]
        w_mods = [m for m in _modules_store.values() if m.get("wave") == wid]
        wave_summary[wid] = {
            "name": w["name"],
            "total": len(w_mods),
            "completed": len([m for m in w_mods if m.get("status") == "completed"]),
            "in_progress": len([m for m in w_mods if m.get("status") in ("analyzing", "converting", "validating", "hitl_review")]),
            "not_started": len([m for m in w_mods if m.get("status") in ("not_started", None)]),
        }

    total = len(_modules_store)
    completed = len([m for m in _modules_store.values() if m.get("status") == "completed"])
    in_progress = len([m for m in _modules_store.values() if m.get("status") in ("analyzing", "converting", "validating", "hitl_review")])

    return {
        "status": "success",
        "modules": modules,
        "total": total,
        "summary": {
            "total": total,
            "completed": completed,
            "in_progress": in_progress,
            "not_started": total - completed - in_progress,
            "progress_pct": round((completed / total * 100) if total > 0 else 0, 1),
        },
        "wave_summary": wave_summary,
        "timestamp": datetime.utcnow().isoformat(),
    }


@payment_api.get("/api/modules/waves")
async def get_wave_plan():
    _load_modules_from_schema()
    wave_config = _get_wave_config()
    orch_config = _get_module_orchestration_config()

    waves = []
    for w in wave_config:
        wid = w["id"]
        w_mods = [m for m in _modules_store.values() if m.get("wave") == wid]
        waves.append({
            **w,
            "modules": w_mods,
            "stats": {
                "total": len(w_mods),
                "completed": len([m for m in w_mods if m.get("status") == "completed"]),
                "in_progress": len([m for m in w_mods if m.get("status") in ("analyzing", "converting", "validating", "hitl_review")]),
                "failed": len([m for m in w_mods if m.get("status") == "failed"]),
            },
        })

    return {
        "status": "success",
        "waves": waves,
        "coexistence": orch_config.get("coexistenceConfig", {}),
        "complexity_levels": orch_config.get("complexityLevels", {}),
        "workstreams": orch_config.get("workstreams", []),
        "timestamp": datetime.utcnow().isoformat(),
    }


@payment_api.get("/api/modules/{module_id}")
async def get_module(module_id: str):
    _load_modules_from_schema()
    mod = _modules_store.get(module_id)
    if not mod:
        return {"status": "error", "error": f"Module {module_id} not found"}
    deps = [_modules_store.get(d) for d in mod.get("dependencies", []) if d in _modules_store]
    dependents = [m for m in _modules_store.values() if module_id in m.get("dependencies", [])]
    return {
        "status": "success",
        "module": mod,
        "dependency_details": deps,
        "dependent_modules": dependents,
        "timestamp": datetime.utcnow().isoformat(),
    }


@payment_api.post("/api/modules")
async def register_module(request: Request):
    _load_modules_from_schema()
    body = await request.json()
    mod_id = body.get("id")
    if not mod_id:
        return {"status": "error", "error": "Module id is required"}
    if not body.get("name"):
        return {"status": "error", "error": "Module name is required"}

    defaults = {
        "status": "not_started",
        "wave": "unassigned",
        "workstreams": ["application"],
        "classCount": 0,
        "methodCount": 0,
        "loc": 0,
        "storedProcedureCount": 0,
        "uiFormCount": 0,
        "dependencies": [],
        "dependents": [],
        "conversionProgress": {"overall": 0, "ui": 0, "application": 0, "data": 0, "testing": 0, "validation": 0},
        "hitlEscalations": 0,
        "qualityScore": 0,
        "cincomPatterns": [],
        "externalIntegrations": [],
        "coexistenceAdapters": [],
    }
    mod = {**defaults, **body}
    _modules_store[mod_id] = mod
    logger.info(f"Registered module: {mod_id} ({mod.get('name')})")
    return {"status": "success", "module": mod, "timestamp": datetime.utcnow().isoformat()}


@payment_api.put("/api/modules/{module_id}")
async def update_module(module_id: str, request: Request):
    _load_modules_from_schema()
    if module_id not in _modules_store:
        return {"status": "error", "error": f"Module {module_id} not found"}
    body = await request.json()
    _modules_store[module_id].update(body)
    logger.info(f"Updated module: {module_id}")
    return {"status": "success", "module": _modules_store[module_id], "timestamp": datetime.utcnow().isoformat()}


@payment_api.put("/api/modules/{module_id}/status")
async def update_module_status(module_id: str, request: Request):
    _load_modules_from_schema()
    if module_id not in _modules_store:
        return {"status": "error", "error": f"Module {module_id} not found"}
    body = await request.json()
    new_status = body.get("status")
    valid_statuses = ["not_started", "analyzing", "converting", "validating", "hitl_review", "completed", "failed", "skipped"]
    if new_status not in valid_statuses:
        return {"status": "error", "error": f"Invalid status. Must be one of: {valid_statuses}"}
    _modules_store[module_id]["status"] = new_status
    if new_status == "completed" and not _modules_store[module_id].get("completedAt"):
        _modules_store[module_id]["completedAt"] = datetime.utcnow().isoformat()
    if new_status in ("analyzing", "converting") and not _modules_store[module_id].get("startedAt"):
        _modules_store[module_id]["startedAt"] = datetime.utcnow().isoformat()
    if body.get("conversionProgress"):
        _modules_store[module_id]["conversionProgress"] = body["conversionProgress"]
    if body.get("qualityScore") is not None:
        _modules_store[module_id]["qualityScore"] = body["qualityScore"]
    if body.get("conversionRunId"):
        _modules_store[module_id]["conversionRunId"] = body["conversionRunId"]
    logger.info(f"Module {module_id} status -> {new_status}")
    return {"status": "success", "module": _modules_store[module_id], "timestamp": datetime.utcnow().isoformat()}


@payment_api.put("/api/modules/{module_id}/wave")
async def assign_module_wave(module_id: str, request: Request):
    _load_modules_from_schema()
    if module_id not in _modules_store:
        return {"status": "error", "error": f"Module {module_id} not found"}
    body = await request.json()
    wave = body.get("wave")
    valid_waves = ["pilot", "wave1", "wave2", "wave3", "unassigned"]
    if wave not in valid_waves:
        return {"status": "error", "error": f"Invalid wave. Must be one of: {valid_waves}"}
    _modules_store[module_id]["wave"] = wave
    logger.info(f"Module {module_id} assigned to wave: {wave}")
    return {"status": "success", "module": _modules_store[module_id], "timestamp": datetime.utcnow().isoformat()}


@payment_api.post("/api/modules/bulk")
async def register_modules_bulk(request: Request):
    _load_modules_from_schema()
    body = await request.json()
    modules_list = body.get("modules", [])
    registered = []
    errors = []
    for mod_data in modules_list:
        mod_id = mod_data.get("id")
        if not mod_id or not mod_data.get("name"):
            errors.append({"data": mod_data, "error": "id and name are required"})
            continue
        defaults = {
            "status": "not_started",
            "wave": "unassigned",
            "workstreams": ["application"],
            "classCount": 0, "methodCount": 0, "loc": 0,
            "storedProcedureCount": 0, "uiFormCount": 0,
            "dependencies": [], "dependents": [],
            "conversionProgress": {"overall": 0, "ui": 0, "application": 0, "data": 0, "testing": 0, "validation": 0},
            "hitlEscalations": 0, "qualityScore": 0,
            "cincomPatterns": [], "externalIntegrations": [], "coexistenceAdapters": [],
        }
        mod = {**defaults, **mod_data}
        _modules_store[mod_id] = mod
        registered.append(mod)
    logger.info(f"Bulk registered {len(registered)} modules ({len(errors)} errors)")
    return {
        "status": "success",
        "registered": len(registered),
        "errors": errors,
        "total_modules": len(_modules_store),
        "timestamp": datetime.utcnow().isoformat(),
    }


# -----------------------------------------------------------------------------
# Azure File Share logging diagnostics endpoints
#   GET  /api/azure-logs/status  – returns handler status, buffer, env vars
#   POST /api/azure-logs/test    – writes a test log entry, flushes to Azure
# -----------------------------------------------------------------------------
@payment_api.get("/api/azure-logs/status")
async def get_azure_logs_status():
    """
    Get Azure File Share logging handler status for debugging.

    Returns handler status including initialization errors, flush errors, and buffer state.
    """
    # Define the .env file path
    env_path = os.path.join(os.path.dirname(__file__), '.env')
    
    # Read .env file if it exists
    env_vars = {}
    if os.path.exists(env_path):
        with open(env_path, 'r') as f:
            for line in f:
                line = line.strip()
                # Skip comments and empty lines
                if line and not line.startswith('#') and '=' in line:
                    key, value = line.split('=', 1)
                    env_vars[key.strip()] = value.strip().strip('"\'')
    
    # Print and log .env variables (redacting sensitive ones)
    print("\n=== .env Variables ===")
    logger.info("=== .env Variables ===")
    
    for key, value in sorted(env_vars.items()):
        # Redact sensitive information
        safe_value = value
        if any(sensitive in key.lower() for sensitive in ['key', 'secret', 'password', 'token', 'connection']):
            safe_value = '***REDACTED***'
        print(f"{key}={safe_value}","$")
        logger.info(f"{key}={safe_value}")
    
    if not azure_fileshare_enabled or not azure_handler:
        error_msg = "Azure File Share logging is not enabled. Check configuration."
        print(f"\nWARNING: {error_msg}")
        logger.warning(error_msg)
        return {
            "status": "disabled",
            "message": "Azure File Share logging is not enabled",
            "environment": {k: '***REDACTED***' if any(s in k.lower() for s in 
                          ['key', 'secret', 'password', 'token', 'connection']) 
                          else v for k, v in env_vars.items()}
        }
    else:
        # If Azure is enabled, return the status
        try:
            handler_status = azure_handler.get_status()
            return {
                "status": "enabled",
                "message": "Azure File Share logging is enabled",
                "environment": {k: '***REDACTED***' if any(s in k.lower() for s in 
                              ['key', 'secret', 'password', 'token', 'connection']) 
                              else v for k, v in env_vars.items()}
            }
        except Exception as e:
            return {
                "status": "error",
                "message": str(e),
                "environment": {k: '***REDACTED***' if any(s in k.lower() for s in 
                              ['key', 'secret', 'password', 'token', 'connection']) 
                              else v for k, v in env_vars.items()}
            }

@payment_api.post("/api/azure-logs/test")
async def test_azure_logs():
    """
    Test Azure File Share logging by writing a test log entry.

    This endpoint forces a test log to be written to Azure File Share to verify connectivity.
    """
    if not azure_fileshare_enabled or not azure_handler:
        return {
            "status": "error",
            "message": "Azure File Share logging is not enabled"
        }

    try:
        # Create a test log record
        test_log = logging.LogRecord(
            name="azure_test",
            level=logging.INFO,
            pathname="",
            lineno=0,
            msg=f"Test log entry from API endpoint at {datetime.utcnow().isoformat()}Z",
            args=(),
            exc_info=None
        )

        # Emit the test log
        azure_handler.emit(test_log)

        # Force immediate flush
        azure_handler.flush()

        # Get handler status
        handler_status = azure_handler.get_status()

        return {
            "status": "success",
            "message": "Test log written to Azure File Share",
            "handler_status": handler_status,
            "timestamp": datetime.utcnow().isoformat() + "Z"
        }
    except Exception as e:
        import traceback
        return {
            "status": "error",
            "error": str(e),
            "traceback": traceback.format_exc(),
            "handler_status": azure_handler.get_status() if azure_handler else None
        }

@payment_api.post("/prompt",
    response_model=PromptResponse,
    tags=["Natural Language Interface"],
    summary="Convert natural language to orchestration",
    description="""
    Convert natural language prompts to JSON-RPC format and execute orchestration.
    
    This endpoint uses OpenAI GPT-4o to intelligently parse travel booking requests
    and convert them into structured JSON format for agent orchestration.
    
    **Features:**
    - Natural language understanding
    - Schema-aligned field extraction
    - Anti-hallucination with null handling
    - Automatic airport code conversion
    - Relative date interpretation
    
    **Example Prompts:**
    - "Book a flight from New York to LA Feb 15"
    - "Business class JFK to LAX for John Doe tomorrow"
    - "Round trip Chicago to Miami next week for 2 people"
    """,
    responses={
        200: {
            "description": "Successfully converted and executed",
            "content": {
                "application/json": {
                    "example": {
                        "jsonrpc": "2.0",
                        "id": 1,
                        "result": {
                            "status": "success",
                            "booking_id": "BK123456"
                        },
                        "_metadata": {
                            "original_prompt": "Book a flight from NYC to LA",
                            "converted_to": {
                                "jsonrpc": "2.0",
                                "method": "agent.execute",
                                "params": {"input": {"origin": "JFK", "destination": "LAX"}}
                            },
                            "tokens_used": 245,
                            "model": "gpt-4o"
                        }
                    }
                }
            }
        },
        400: {
            "description": "Invalid prompt or conversion failed",
            "content": {
                "application/json": {
                    "example": {
                        "status": "error",
                        "error": "No prompt provided"
                    }
                }
            }
        }
    }
)
async def prompt_to_orchestration(prompt_request: PromptRequest):
    """
    Natural language prompt endpoint that converts text to JSON and executes orchestration.
    
    This endpoint accepts natural language text and uses OpenAI to convert it into
    the appropriate JSON format for orchestration, then executes it.
    
    Args:
        prompt_request: PromptRequest containing the natural language prompt
        
    Returns:
        PromptResponse with execution result and conversion metadata
    """
    from datetime import datetime
    
    # Check if OpenAI client is available
    if not openai_client:
        return {
            "status": "error",
            "error": "OpenAI client not initialized. Please set OPENAI_API_KEY environment variable.",
            "timestamp": datetime.utcnow().isoformat() + "Z"
        }
    
    try:
        # Extract prompt from request
        prompt = prompt_request.prompt
        
        if not prompt or not prompt.strip():
            return {
                "status": "error",
                "error": "No prompt provided. Please provide a natural language prompt.",
                "timestamp": datetime.utcnow().isoformat() + "Z"
            }
        
        logger.info(f"📝 Received prompt: {prompt[:100]}...")
        
        # Load system prompt from Jinja2 template with configuration
        try:
            if template_env and prompt_config:
                # Render template with configuration variables
                template = template_env.get_template('system_prompts/travel_booking_converter.j2')
                system_prompt = template.render(**prompt_config)
                logger.info("✅ Using Jinja2 template for system prompt")
            else:
                # Fallback to hardcoded prompt if template loading failed
                raise Exception("Template environment not initialized")
        except Exception as e:
            logger.warning(f"⚠️  Failed to load template: {e}. Using fallback prompt.")
            # Minimal fallback prompt
            system_prompt = """You are a precise JSON converter for travel booking. Convert natural language to JSON-RPC 2.0 format.
Extract ONLY explicitly stated information. Use null for missing fields. Output pure JSON only.

Required structure:
{
    "jsonrpc": "2.0",
    "method": "agent.execute",
    "params": {
        "input": {
            "origin": "IATA code",
            "destination": "IATA code",
            "departure_date": "YYYY-MM-DD",
            "return_date": "YYYY-MM-DD or null",
            "passengers": 1,
            "traveler": {"name": null, "email": null, "level": null},
            "preferences": {"class": null, "hotel_stars": null}
        }
    },
    "id": 1
}

Airport codes: New York→JFK, Los Angeles→LAX, Chicago→ORD, San Francisco→SFO
Dates: Use current date 2026-01-29 as reference
Output ONLY JSON - no explanations."""
        
        # Call OpenAI to convert prompt to JSON
        logger.info("🤖 Converting prompt to JSON using OpenAI...")
        try:
            completion = openai_client.chat.completions.create(
                model="gpt-4o",
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": prompt}
                ],
                temperature=0.1,  # Very low temperature for deterministic output
                max_tokens=500,
                response_format={"type": "json_object"},  # Force JSON output
                timeout=30.0,  # 30 second timeout
            )
        except Exception as openai_error:
            logger.error(f"❌ OpenAI API error: {openai_error}")
            error_message = str(openai_error)
            
            # Provide helpful error messages based on error type
            if "SSL" in error_message or "CERTIFICATE" in error_message:
                return {
                    "status": "error",
                    "error": "SSL Certificate verification failed. This is common on macOS.",
                    "details": error_message,
                    "fixes": [
                        "1. Run: /Applications/Python\\ 3.11/Install\\ Certificates.command",
                        "2. Or: pip install --upgrade certifi",
                        "3. Or set: export OPENAI_DISABLE_SSL_VERIFY=true (dev only, then restart server)"
                    ],
                    "timestamp": datetime.utcnow().isoformat() + "Z"
                }
            elif "Connection" in error_message or "ConnectError" in str(type(openai_error)):
                return {
                    "status": "error",
                    "error": "Cannot connect to OpenAI API. Please check your internet connection and firewall settings.",
                    "details": error_message,
                    "timestamp": datetime.utcnow().isoformat() + "Z"
                }
            elif "API key" in error_message or "authentication" in error_message.lower():
                return {
                    "status": "error",
                    "error": "OpenAI API authentication failed. Please check your OPENAI_API_KEY environment variable.",
                    "details": error_message,
                    "timestamp": datetime.utcnow().isoformat() + "Z"
                }
            elif "timeout" in error_message.lower():
                return {
                    "status": "error",
                    "error": "OpenAI API request timed out. Please try again.",
                    "details": error_message,
                    "timestamp": datetime.utcnow().isoformat() + "Z"
                }
            else:
                return {
                    "status": "error",
                    "error": f"OpenAI API error: {error_message}",
                    "timestamp": datetime.utcnow().isoformat() + "Z"
                }
        
        # Extract JSON response
        json_response = completion.choices[0].message.content.strip()
        logger.info(f"🔄 OpenAI response: {json_response}")
        
        # Parse the JSON
        import json
        try:
            rpc_request = json.loads(json_response)
        except json.JSONDecodeError as e:
            logger.error(f"Failed to parse OpenAI response as JSON: {e}")
            return {
                "status": "error",
                "error": f"Failed to convert prompt to valid JSON: {str(e)}",
                "openai_response": json_response,
                "timestamp": datetime.utcnow().isoformat() + "Z"
            }
        
        # Validate it's a proper JSON-RPC request
        if not isinstance(rpc_request, dict) or "method" not in rpc_request:
            return {
                "status": "error",
                "error": "Invalid JSON-RPC format from OpenAI",
                "openai_response": json_response,
                "timestamp": datetime.utcnow().isoformat() + "Z"
            }
        
        # Create RPCRequest object
        rpc_req = RPCRequest(
            jsonrpc=rpc_request.get("jsonrpc", "2.0"),
            method=rpc_request["method"],
            params=rpc_request.get("params"),
            id=rpc_request.get("id", 1)
        )
        
        logger.info(f"✅ Converted to RPC: method={rpc_req.method}, params={rpc_req.params}")
        
        # Execute the RPC request using the existing rpc handler
        raw_result = await rpc(rpc_req)
        
        # Parse and format the bulk response using LLM for better user experience
        logger.info("🔄 Parsing orchestration response using LLM...")
        try:
            # Load response formatter template
            if template_env:
                try:
                    formatter_template = template_env.get_template('system_prompts/response_formatter.j2')
                    parse_prompt = formatter_template.render(
                        original_prompt=prompt,
                        technical_response=json.dumps(raw_result, indent=2)
                    )
                    logger.info("✅ Using Jinja2 template for response formatting")
                except Exception as template_error:
                    logger.warning(f"⚠️  Failed to load formatter template: {template_error}. Using fallback.")
                    # Fallback to inline prompt
                    parse_prompt = f"""You are a helpful assistant that formats technical API responses into user-friendly messages.

Original user request: "{prompt}"

Technical API Response:
{json.dumps(raw_result, indent=2)}

Please analyze this response and provide:
1. A clear, concise summary of what happened
2. Key results or booking details (if applicable)
3. Any important status information
4. Next steps or recommendations for the user

Format your response as JSON with these fields:
{{
    "summary": "Brief summary of the operation result",
    "status": "success/error/pending",
    "details": {{
        "key_info": "Important information extracted from the response"
    }},
    "message": "User-friendly message explaining what happened",
    "next_steps": ["List of recommended next steps if any"]
}}

Keep it concise and user-friendly. Extract only the most relevant information."""
            else:
                # Fallback when template_env is not available
                parse_prompt = f"""You are a helpful assistant that formats technical API responses into user-friendly messages.

Original user request: "{prompt}"

Technical API Response:
{json.dumps(raw_result, indent=2)}

Please analyze this response and provide a concise summary in JSON format with fields: summary, status, details, message, and next_steps."""

            # Call OpenAI to parse and format the response
            parse_completion = openai_client.chat.completions.create(
                model="gpt-4o",
                messages=[
                    {"role": "system", "content": "You are a helpful assistant that formats technical responses into user-friendly messages."},
                    {"role": "user", "content": parse_prompt}
                ],
                temperature=0.3,
                max_tokens=800,
                response_format={"type": "json_object"},
                timeout=30.0
            )
            
            # Parse the formatted response
            formatted_response = json.loads(parse_completion.choices[0].message.content.strip())
            logger.info("✅ Response parsed and formatted successfully")
            
            # Build the final response with both formatted and raw data
            result = {
                "jsonrpc": "2.0",
                "id": rpc_req.id,
                "result": formatted_response,
                "_metadata": {
                    "original_prompt": prompt,
                    "converted_to": rpc_request,
                    "tokens_used": {
                        "prompt_conversion": completion.usage.total_tokens,
                        "response_parsing": parse_completion.usage.total_tokens,
                        "total": completion.usage.total_tokens + parse_completion.usage.total_tokens
                    },
                    "model": completion.model,
                    "raw_orchestration_result": raw_result  # Keep original for debugging
                }
            }
            
            return result
            
        except Exception as parse_error:
            logger.warning(f"⚠️  Failed to parse response with LLM: {parse_error}. Returning raw result.")
            # If parsing fails, return the original result with metadata
            if isinstance(raw_result, dict):
                raw_result["_metadata"] = {
                    "original_prompt": prompt,
                    "converted_to": rpc_request,
                    "tokens_used": completion.usage.total_tokens,
                    "model": completion.model,
                    "parsing_error": str(parse_error)
                }
            return raw_result
        
    except Exception as e:
        logger.error(f"Error in prompt_to_orchestration: {e}")
        import traceback
        traceback.print_exc()
        return {
            "status": "error",
            "error": str(e),
            "timestamp": datetime.utcnow().isoformat() + "Z"
        }


# =============================================================================
# CHAT API - S2S IVR Voice/Chat Interface
# =============================================================================

class ChatRequest(BaseModel):
    """Chat message request"""
    message: str
    session_id: Optional[str] = None
    context: Optional[Dict[str, Any]] = None

class ChatResponse(BaseModel):
    """Chat message response"""
    message: str
    is_html: bool = False
    action_taken: Optional[str] = None
    data: Optional[Dict[str, Any]] = None
    session_id: Optional[str] = None

# Store chat sessions
chat_sessions: Dict[str, Dict[str, Any]] = {}

# =========================================================================
# Schema-driven chat config loader (v9)
# All chat behavior is driven by .phtnai/PHTN-SCHEMA.json chatInterface
# =========================================================================

def _get_chat_config():
    """Load chat interface config from PHTN-SCHEMA.json via schema_config."""
    try:
        from core.schema_config import get_config
        cfg = get_config()
        return cfg.chat_interface
    except Exception:
        return None


async def _call_sub_agent(url: str, method: str, params: Dict[str, Any], context: Dict[str, Any]) -> Dict[str, Any]:
    """Call a sub-agent via A2A JSON-RPC. Falls back to empty result on failure."""
    payload = {
        "jsonrpc": "2.0",
        "id": str(uuid.uuid4()),
        "method": method,
        "params": {"input": params, "context": context}
    }
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(url, json=payload)
            resp.raise_for_status()
            data = resp.json()
            result = data.get("result", {})
            if isinstance(result, dict) and "output" in result:
                return result["output"]
            return result
    except Exception as e:
        logger.warning(f"Sub-agent call to {url} failed: {e}")
        return {}


@payment_api.post("/api/chat",
    response_model=ChatResponse,
    tags=["Chat Interface"],
    summary="Schema-driven chat endpoint - all behavior from PHTN-SCHEMA.json"
)
async def chat_endpoint(request: ChatRequest):
    """
    Config-driven chat endpoint. All keywords, thresholds, mock data,
    response templates, and help content are read from PHTN-SCHEMA.json chatInterface.
    """
    import re
    from datetime import datetime

    chat_cfg = _get_chat_config()
    if not chat_cfg or not chat_cfg.enabled:
        return ChatResponse(
            message="Chat interface is not enabled in the current schema configuration.",
            is_html=False,
            session_id=request.session_id or str(uuid.uuid4())
        )

    message = request.message.strip()
    session_id = request.session_id or str(uuid.uuid4())

    if session_id not in chat_sessions:
        chat_sessions[session_id] = {
            "created_at": datetime.utcnow().isoformat(),
            "history": [],
            "conversation_state": "INTENT_GATHERING",
            "violation_count": 0,
            "caller_id": f"CALLER-{session_id[:8]}"
        }

    session = chat_sessions[session_id]
    session["history"].append({"role": "user", "content": message, "timestamp": datetime.utcnow().isoformat()})

    lower_message = message.lower()

    try:
        # --- GOVERNANCE INPUT CHECK (real sub-agent at :7013) ---
        gov_result = await _call_sub_agent(
            "http://localhost:7013/rpc", "agent.execute",
            {"text": message, "check_type": "input", "skill": "check.toxicity"},
            {"governance": {"violation_count": session.get("violation_count", 0)}}
        )
        # Also call PII check
        pii_result = await _call_sub_agent(
            "http://localhost:7013/rpc", "agent.execute",
            {"text": message, "skill": "check.pii"}, {}
        )

        toxicity_ok = gov_result.get("toxicity_ok", True)
        toxicity_score = gov_result.get("toxicity_score", 0.0)
        kill_switch = gov_result.get("kill_switch", False)
        violation_count = gov_result.get("violation_count", 0)
        session["violation_count"] = violation_count

        if kill_switch:
            session["conversation_state"] = "KILLED"
            kill_reason = gov_result.get("kill_reason", "Safety violation")
            gov_responses = chat_cfg.governance.responses if chat_cfg.governance else None
            resp_text = gov_responses.killSwitch.replace("{kill_reason}", kill_reason) if gov_responses and gov_responses.killSwitch else f"Conversation terminated: {kill_reason}"
            return ChatResponse(
                message=resp_text, is_html=False, action_taken="kill_switch",
                data={"kill_reason": kill_reason, "violation_count": violation_count,
                      "detection_method": gov_result.get("detection_method", "unknown")},
                session_id=session_id
            )

        if not toxicity_ok:
            gov_responses = chat_cfg.governance.responses if chat_cfg.governance else None
            resp_text = gov_responses.toxicityDeflection if gov_responses and gov_responses.toxicityDeflection else "I understand you may be frustrated. How can I help you?"
            return ChatResponse(
                message=resp_text, is_html=False, action_taken="toxicity_deflected",
                data={"toxicity_score": toxicity_score, "violation_count": violation_count,
                      "detection_method": gov_result.get("detection_method", "unknown")},
                session_id=session_id
            )

        pii_warning = ""
        pii_ok = pii_result.get("pii_ok", True)
        if not pii_ok:
            pii_types = ", ".join(pii_result.get("pii_detected", []))
            pii_tpl = ""
            if chat_cfg.governance and chat_cfg.governance.responses:
                pii_tpl = chat_cfg.governance.responses.piiWarning
            pii_warning = pii_tpl.replace("{pii_types}", pii_types) if pii_tpl else f"\n\n*Note: Sensitive data detected ({pii_types}) and has been masked in our logs for your protection.*"

        help_keywords = chat_cfg.helpConfig.keywords if chat_cfg.helpConfig else ["help"]
        if any(re.search(r'\b' + re.escape(kw) + r'\b', lower_message) for kw in help_keywords):
            return _schema_handle_help(session_id, chat_cfg)

        # --- INTENT CLASSIFICATION (real sub-agent at :7011) ---
        intent_result = await _call_sub_agent(
            "http://localhost:7011/rpc", "agent.execute",
            {"transcribed_text": message, "conversation_state": session.get("conversation_state", "INTENT_GATHERING"),
             "caller_id": session.get("caller_id", ""), "skill": "classify.intent"}, {}
        )

        intent = intent_result.get("intent", "unclear")
        confidence = intent_result.get("confidence", 0.0)
        entities = intent_result.get("entities", {})
        requires_action = intent_result.get("requires_action", False)
        requires_clarification = intent_result.get("requires_clarification", False)

        # --- ACTION EXECUTION (real sub-agent at :7012) ---
        action_data = None
        if requires_action:
            action_data = await _call_sub_agent(
                "http://localhost:7012/rpc", "agent.execute",
                {"intent": intent, "entities": entities,
                 "target_system": intent_result.get("target_system", "crm"),
                 "action_type": intent_result.get("action_type", "web"),
                 "skill": "execute.web" if intent_result.get("action_type") != "kb_search" else "search.kb"}, {}
            )

        if requires_clarification:
            response_text = intent_result.get("clarification_question", "Could you please clarify?")
            action_taken = "clarification_needed"
            session["conversation_state"] = "INTENT_GATHERING"
        elif action_data and action_data.get("success"):
            spoken = (action_data.get("extracted_data") or {}).get("spoken_response")
            if spoken:
                response_text = spoken
            else:
                response_text = _schema_format_action_response(intent, action_data, entities, chat_cfg)
            action_taken = "action_completed"
            session["conversation_state"] = "RESOLUTION"
        elif intent_result.get("suggested_response"):
            response_text = intent_result["suggested_response"]
            action_taken = "direct_response"
            session["conversation_state"] = "RESOLUTION"
        else:
            response_text = chat_cfg.responses.get("fallback", "How can I help you?")
            action_taken = "fallback_response"
            session["conversation_state"] = "INTENT_GATHERING"

        response_text += pii_warning

        return ChatResponse(
            message=response_text, is_html=False, action_taken=action_taken,
            data={
                "intent": intent, "confidence": confidence, "entities": entities,
                "requires_action": requires_action, "action_data": action_data,
                "conversation_state": session["conversation_state"],
                "classification_method": intent_result.get("classification_method", "unknown"),
                "detection_method": gov_result.get("detection_method", "unknown"),
            },
            session_id=session_id
        )

    except Exception as e:
        logger.error(f"Chat error: {e}", exc_info=True)
        return ChatResponse(
            message="I'm sorry, I encountered an issue processing your request. Could you please try again?",
            is_html=False,
            session_id=session_id
        )


def _schema_governance_input_check(message: str, session: Dict, chat_cfg) -> Dict[str, Any]:
    """Governance check driven by chatInterface.governance from schema."""
    import re
    lower = message.lower()

    gov = chat_cfg.governance
    tox_cfg = gov.toxicity if gov else None

    severe_keywords = tox_cfg.severeKeywords if tox_cfg else []
    mild_keywords = tox_cfg.mildKeywords if tox_cfg else []
    severe_score = tox_cfg.severeScore if tox_cfg else 0.95
    mild_score = tox_cfg.mildScore if tox_cfg else 0.6
    threshold = tox_cfg.threshold if tox_cfg else 0.5
    ks_threshold = tox_cfg.killSwitchThreshold if tox_cfg else 0.9
    max_violations = tox_cfg.maxViolations if tox_cfg else 3

    toxicity_score = 0.0
    for kw in severe_keywords:
        if re.search(r'\b' + re.escape(kw) + r'\b', lower):
            toxicity_score = max(toxicity_score, severe_score)
    for kw in mild_keywords:
        if re.search(r'\b' + re.escape(kw) + r'\b', lower):
            toxicity_score = max(toxicity_score, mild_score)

    toxicity_ok = toxicity_score < threshold

    violation_count = session.get("violation_count", 0)
    if not toxicity_ok:
        violation_count += 1
        session["violation_count"] = violation_count

    kill_switch = toxicity_score >= ks_threshold or violation_count >= max_violations

    pii_patterns = gov.pii if gov else {}
    pii_detected = []
    for pii_type, pattern in pii_patterns.items():
        if re.search(pattern, message):
            pii_detected.append(pii_type)

    pii_ok = len(pii_detected) == 0

    response = None
    kill_reason = None
    gov_responses = gov.responses if gov else None

    if kill_switch:
        kill_reason = f"Repeated violations (count: {violation_count})" if violation_count >= max_violations else "Severe threat detected"
        if gov_responses and gov_responses.killSwitch:
            response = gov_responses.killSwitch.replace("{kill_reason}", kill_reason)
        else:
            response = f"This conversation has been terminated. Reason: {kill_reason}"

    elif not toxicity_ok:
        if gov_responses and gov_responses.toxicityDeflection:
            response = gov_responses.toxicityDeflection
        else:
            response = "I understand you may be frustrated. How can I help you?"

    return {
        "toxicity_ok": toxicity_ok,
        "toxicity_score": toxicity_score,
        "pii_ok": pii_ok,
        "pii_detected": pii_detected,
        "kill_switch": kill_switch,
        "kill_reason": kill_reason,
        "violation_count": violation_count,
        "response": response
    }


def _schema_classify_intent(message: str, session: Dict, chat_cfg) -> Dict[str, Any]:
    """Intent classification driven by chatInterface.nlpConfig from schema.
    Supports RULE_BASED (keyword matching) and LLM_BASED (OpenAI API) modes.
    When LLM_BASED fails and fallbackToRuleBased is true, falls back to rules.
    """
    nlp = chat_cfg.nlpConfig
    detection_mode = nlp.intentDetection if nlp else "RULE_BASED"

    if detection_mode == "LLM_BASED" and nlp and nlp.llmConfig:
        result = _llm_classify_intent(message, session, chat_cfg)
        if result is not None:
            return result
        if not nlp.llmConfig.fallbackToRuleBased:
            return _build_unclear_result(chat_cfg)
        logger.warning("LLM intent classification failed, falling back to RULE_BASED")

    return _rule_based_classify_intent(message, session, chat_cfg)


def _llm_classify_intent(message: str, session: Dict, chat_cfg) -> Optional[Dict[str, Any]]:
    """Call OpenAI (or compatible) LLM for intent classification.
    Returns None on failure so caller can decide on fallback."""
    import httpx
    import json as _json
    import os as _os

    nlp = chat_cfg.nlpConfig
    llm_cfg = nlp.llmConfig
    action_mapping = nlp.actionMapping if nlp else {}
    supported = set(nlp.supportedIntents) if nlp else set()

    base_url = llm_cfg.baseUrl.rstrip("/")
    api_url = f"{base_url}/chat/completions"

    system_prompt = llm_cfg.systemPrompt or ""
    user_prompt = f'Customer message: "{message}"'

    api_key = _os.environ.get("OPENAI_API_KEY", "")
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }

    try:
        with httpx.Client(timeout=llm_cfg.timeoutSeconds) as client:
            resp = client.post(api_url, headers=headers, json={
                "model": llm_cfg.model,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
                "temperature": llm_cfg.temperature,
                "max_tokens": llm_cfg.maxTokens,
                "response_format": {"type": "json_object"},
            })
            resp.raise_for_status()
            raw_response = resp.json()["choices"][0]["message"]["content"]

        logger.info(f"OpenAI raw response: {raw_response[:300]}")

        cleaned = raw_response.strip()
        if cleaned.startswith("```"):
            cleaned = cleaned.split("\n", 1)[-1]
            if cleaned.endswith("```"):
                cleaned = cleaned[:-3]
            cleaned = cleaned.strip()

        parsed = _json.loads(cleaned)

        intent = parsed.get("intent", "unclear")
        if intent not in supported and intent != "unclear":
            logger.warning(f"LLM returned unsupported intent '{intent}', mapping to unclear")
            intent = "unclear"

        confidence = float(parsed.get("confidence", 0.8))
        confidence = max(0.0, min(1.0, confidence))
        entities = parsed.get("entities", {})
        if not isinstance(entities, dict):
            entities = {}
        entities = {k: v for k, v in entities.items() if v and v != "..."}

        if intent in ["technical_support", "complaint"] and "issue_description" not in entities:
            entities["issue_description"] = message

        action_info = action_mapping.get(intent, {"requires_action": False})
        if isinstance(action_info, dict):
            requires_action = action_info.get("requires_action", False)
        else:
            requires_action = False
            action_info = {}

        requires_clarification = parsed.get("requires_clarification", intent == "unclear")
        suggested_response = parsed.get("suggested_response")

        if not suggested_response and not requires_action:
            responses = chat_cfg.responses or {}
            suggested_response = responses.get(intent)

        clarification_q = None
        if requires_clarification:
            responses = chat_cfg.responses or {}
            clarification_q = responses.get("clarification", "Could you please clarify what you need help with?")

        return {
            "intent": intent,
            "confidence": round(confidence, 3),
            "entities": entities,
            "requires_action": requires_action,
            "requires_clarification": requires_clarification,
            "clarification_question": clarification_q,
            "suggested_response": suggested_response,
            "action_type": action_info.get("action_type") if isinstance(action_info, dict) else None,
            "target_system": action_info.get("target_system") if isinstance(action_info, dict) else None,
            "_llm_used": True,
            "_llm_model": llm_cfg.model,
        }

    except httpx.ConnectError:
        logger.error(f"Cannot connect to OpenAI API at {base_url}. Check your API key and network.")
        return None
    except httpx.TimeoutException:
        logger.error(f"OpenAI request timed out after {llm_cfg.timeoutSeconds}s")
        return None
    except _json.JSONDecodeError as e:
        logger.error(f"Failed to parse LLM JSON response: {e}. Raw: {raw_response[:200]}")
        return None
    except Exception as e:
        logger.error(f"LLM intent classification error: {e}", exc_info=True)
        return None


def _build_unclear_result(chat_cfg) -> Dict[str, Any]:
    """Return an 'unclear' intent result when LLM fails and no fallback."""
    responses = chat_cfg.responses or {}
    return {
        "intent": "unclear",
        "confidence": 0.0,
        "entities": {},
        "requires_action": False,
        "requires_clarification": True,
        "clarification_question": responses.get("clarification", "Could you please clarify what you need help with?"),
        "suggested_response": None,
        "action_type": None,
        "target_system": None,
    }


def _rule_based_classify_intent(message: str, session: Dict, chat_cfg) -> Dict[str, Any]:
    """Rule-based intent classification using keyword matching from schema."""
    import re
    lower = message.lower()

    nlp = chat_cfg.nlpConfig
    intent_keywords = nlp.intentKeywords if nlp else {}
    scoring = nlp.intentScoring if nlp else None
    base_score = scoring.baseScore if scoring else 0.5
    match_mult = scoring.matchMultiplier if scoring else 0.15
    min_conf = scoring.minConfidenceThreshold if scoring else 0.4
    action_mapping = nlp.actionMapping if nlp else {}

    best_intent = "unclear"
    best_score = 0.0

    for intent, keywords in intent_keywords.items():
        score = 0.0
        matches = 0
        for kw in keywords:
            if kw in lower:
                matches += 1
                score += len(kw) / max(len(lower), 1)
        if matches > 0:
            score = min(base_score + (matches * match_mult) + score, 1.0)
            if score > best_score:
                best_score = score
                best_intent = intent

    if best_score < min_conf:
        best_intent = "unclear"

    entities = {}
    entity_patterns = nlp.entityPatterns if nlp else {}
    for entity_name, ep_raw in entity_patterns.items():
        pattern = ep_raw.get("pattern", "") if isinstance(ep_raw, dict) else str(ep_raw)
        min_len = ep_raw.get("minLength", 0) if isinstance(ep_raw, dict) else 0
        if pattern:
            m = re.search(pattern, message)
            if m:
                val = m.group(1) if m.lastindex else m.group(0)
                if len(val) >= min_len:
                    entities[entity_name] = val

    if best_intent in ["technical_support", "complaint"]:
        entities["issue_description"] = message

    action_info = action_mapping.get(best_intent, {"requires_action": False})
    if isinstance(action_info, dict):
        requires_action = action_info.get("requires_action", False)
    else:
        requires_action = False
        action_info = {}

    requires_clarification = best_intent == "unclear"

    responses = chat_cfg.responses or {}
    suggested_response = responses.get(best_intent)

    clarification_q = responses.get("clarification", "Could you please clarify what you need help with?")

    return {
        "intent": best_intent,
        "confidence": round(best_score, 3),
        "entities": entities,
        "requires_action": requires_action,
        "requires_clarification": requires_clarification,
        "clarification_question": clarification_q if requires_clarification else None,
        "suggested_response": suggested_response,
        "action_type": action_info.get("action_type"),
        "target_system": action_info.get("target_system")
    }


def _schema_execute_action(intent: str, entities: Dict, session: Dict, chat_cfg) -> Dict[str, Any]:
    """Action execution driven by chatInterface.mockData from schema."""
    from datetime import datetime
    import uuid as _uuid

    mock_data = chat_cfg.mockData or {}
    intent_mock = mock_data.get(intent)

    if not intent_mock:
        return {"success": False, "error": f"No mock data for intent: {intent}", "action_log": []}

    data = dict(intent_mock)

    if intent == "account_lookup":
        acct = entities.get("account_number", entities.get("customer_id", data.get("account_number", "N/A")))
        data["account_number"] = acct
        action_log = [f"Searching CRM for account: {acct}", "Account found - extracting details"]
    elif intent == "billing_inquiry":
        acct = entities.get("account_number", data.get("account_number", "N/A"))
        data["account_number"] = acct
        action_log = [f"Looking up billing for account: {acct}", "Billing data retrieved"]
    elif intent == "technical_support":
        query = entities.get("issue_description", "technical issue")
        data["search_query"] = query
        action_log = [f"Searching knowledge base for: {query}", "Found relevant articles"]
    elif intent == "complaint":
        ticket_id = f"TKT-{datetime.utcnow().strftime('%Y%m%d')}-{_uuid.uuid4().hex[:6].upper()}"
        data["ticket_id"] = ticket_id
        action_log = ["Opening ticketing system", f"Created complaint ticket: {ticket_id}"]
    else:
        action_log = [f"Executing action for intent: {intent}"]

    return {
        "success": True,
        "extracted_data": data,
        "action_log": action_log
    }


def _schema_format_action_response(intent: str, action_data: Dict, entities: Dict, chat_cfg) -> str:
    """Format action response using chatInterface.responseTemplates from schema."""
    templates = chat_cfg.responseTemplates or {}
    template = templates.get(intent)
    data = action_data.get("extracted_data", {})

    if not template:
        return "I've processed your request. Is there anything else I can help you with?"

    if intent == "billing_inquiry":
        charges = data.get("recent_charges", [])
        charges_text = ""
        for c in charges:
            if isinstance(c, dict):
                charges_text += f"\n- {c.get('date', '')}: {c.get('description', '')} - {c.get('amount', '')}"
        data["charges_text"] = charges_text

    try:
        return template.format(**{k: v for k, v in data.items() if isinstance(v, (str, int, float))})
    except KeyError:
        result = template
        for k, v in data.items():
            if isinstance(v, (str, int, float)):
                result = result.replace("{" + k + "}", str(v))
        return result


def _schema_handle_help(session_id: str, chat_cfg) -> ChatResponse:
    """Return help information from chatInterface.helpConfig in schema."""
    content = ""
    if chat_cfg.helpConfig:
        content = chat_cfg.helpConfig.content
    if not content:
        content = "Type your question and I'll do my best to help."

    return ChatResponse(
        message=content,
        is_html=False,
        action_taken="help_shown",
        session_id=session_id
    )




@payment_api.post("/rpc")
async def rpc(req: RPCRequest):
    from datetime import datetime

    # Log Azure File Share connection details on first RPC request
    if azure_fileshare_enabled and azure_handler:
        logger.info(f"📤 Azure File Share Logging Active:")
        logger.info(f"   Share: {os.getenv('AZURE_FILE_SHARE', 'fs-dev-app-logs')}")
        logger.info(f"   Directory: {os.getenv('AZURE_FILESHARE_DIRECTORY', 'agent-logs')}")
        logger.info(f"   File: {os.getenv('AZURE_FILESHARE_FILENAME', 'super-agent-logs.log')}")
        logger.info(f"   Format: {os.getenv('AZURE_FILESHARE_LOG_FORMAT', 'json')}")
        logger.info(f"   Status: ✅ Connected")

    # Log the method being called for debugging
    logger.debug(f"RPC Method called: {req.method}")
    
    if req.method == "health.check":
        # Fast path for health checks - no concurrency control needed
        return {"jsonrpc": "2.0", "id": req.id, "result": {"status": "ok", "name": SUPER_AGENT_NAME, "version": "1.0.0"}}
    
    if req.method == "a2a.describe":
        card = await get_agent_card()
        return {"jsonrpc": "2.0", "id": req.id, "result": card}
    
    if req.method == "agent.execute":
        # =================================================================
        # HIGH-VOLUME ORCHESTRATION EXECUTION
        # =================================================================
        # Uses concurrency controls for production-grade request handling:
        # - Bounded concurrency (semaphores)
        # - Connection pooling
        # - Rate limiting per agent
        # - Automatic backpressure
        # =================================================================
        params = req.params or {}
        payload = params.get("input", {})
        orchestration_id = str(uuid.uuid4())
        
        # Execute with concurrency controls if high-volume handler is available
        if high_volume_handler:
            try:
                async with high_volume_handler.execute_orchestration(orchestration_id) as ctx:
                    logger.info(f"🎯 Starting orchestration {orchestration_id} with concurrency controls")
                    result = await orch.run(payload)
                    logger.info(f"✅ Orchestration {orchestration_id} completed")
                    return {"jsonrpc": "2.0", "id": req.id, "result": result}
            except Exception as e:
                logger.error(f"❌ Orchestration {orchestration_id} failed: {e}")
                return {
                    "jsonrpc": "2.0", 
                    "id": req.id, 
                    "error": {"code": -32000, "message": str(e), "data": {"orchestration_id": orchestration_id}}
                }
        else:
            # Fallback without concurrency controls
            result = await orch.run(payload)
            return {"jsonrpc": "2.0", "id": req.id, "result": result}
    
    # Common A2A inspector methods
    if req.method == "ping":
        return {"jsonrpc": "2.0", "id": req.id, "result": {"status": "pong", "timestamp": datetime.utcnow().isoformat() + "Z"}}
    
    if req.method == "agent.info":
        return {"jsonrpc": "2.0", "id": req.id, "result": {
            "id": SUPER_AGENT_NAME,
            "name": SUPER_AGENT_NAME,
            "version": "1.0.0",
            "status": "online",
            "capabilities": ["orchestration", "handoff", "a2a-jsonrpc"]
        }}
    
    if req.method == "agent.capabilities":
        return {"jsonrpc": "2.0", "id": req.id, "result": {
            "orchestration": True,
            "handoff": True,
            "a2a-jsonrpc": True,
            "multi-agent": True,
            "langgraph": True
        }}
    
    if req.method == "agent.status":
        return {"jsonrpc": "2.0", "id": req.id, "result": {
            "status": "online",
            "health": "ok",
            "uptime": "active",
            "ready": True
        }}
    
    # Message handling methods - multiple variations
    if req.method in ["message.send", "agent.message", "send", "message", "chat", "converse"]:
        params = req.params or {}
        message_content = params.get("message", params.get("content", params.get("text", params.get("input", params))))
        
        # Format response according to A2A inspector SendMessageResponse schema
        message_id = str(uuid.uuid4())
        task_id = str(uuid.uuid4())
        context_id = str(uuid.uuid4())
        
        try:
            # Try orchestrator first, fallback to simple response
            if isinstance(message_content, str):
                orchestrator_input = {"message": message_content}
            elif isinstance(message_content, dict):
                orchestrator_input = message_content
            else:
                orchestrator_input = {"input": str(message_content)}
                
            result = await orch.run(orchestrator_input)
            response_content = str(result.get("output", result)) if isinstance(result, dict) else str(result)
        except Exception as e:
            # Fallback to simple response if orchestrator fails
            print(f"[WARN] Orchestrator failed, using fallback: {str(e)}")
            response_content = f"Super agent received: {message_content}. Orchestrator temporarily unavailable, but message processed."
        
        return {"jsonrpc": "2.0", "id": req.id, "result": {
            "id": task_id,
            "contextId": context_id,
            "status": {
                "state": "completed",
                "progress": 100,
                "message": {
                    "messageId": str(uuid.uuid4()),
                    "role": "agent",
                    "parts": [
                        {
                            "type": "text",
                            "text": "Super agent processing completed"
                        }
                    ]
                }
            },
            "messageId": message_id,
            "role": "agent",
            "parts": [
                {
                    "type": "text",
                    "text": response_content
                }
            ]
        }}
    
    # Additional A2A inspector methods
    if req.method == "system.listMethods":
        return {"jsonrpc": "2.0", "id": req.id, "result": [
            "health.check", "a2a.describe", "agent.execute", "ping", "agent.info", 
            "agent.capabilities", "agent.status", "message.send", "agent.message",
            "send", "message", "chat", "converse", "system.listMethods", "system.describe"
        ]}
    
    if req.method == "system.describe":
        return {"jsonrpc": "2.0", "id": req.id, "result": {
            "name": SUPER_AGENT_NAME,
            "version": "1.0.0",
            "description": "LangGraph super-agent orchestrating sub-agents via A2A JSON-RPC",
            "methods": [
                "health.check", "a2a.describe", "agent.execute", "ping", "agent.info",
                "agent.capabilities", "agent.status", "message.send", "agent.message"
            ]
        }}
    
    # Enhanced RCA methods - MUST BE BEFORE GENERIC FALLBACK
    if req.method == "rca.analyze":
        if not HAS_ENHANCED_ORCHESTRATOR:
            return {"jsonrpc": "2.0", "id": req.id, "error": {"code": -32601, "message": "Enhanced RCA orchestrator not available (requires 'shared' module)"}}
        params = req.params or {}
        time_window = params.get("time_window", "10m")
        result = await enhanced_orchestrator.run_periodic_analysis(time_window)
        return {"jsonrpc": "2.0", "id": req.id, "result": result}
    
    if req.method == "incidents.list":
        if not HAS_ENHANCED_ORCHESTRATOR:
            return {"jsonrpc": "2.0", "id": req.id, "error": {"code": -32601, "message": "Enhanced RCA orchestrator not available (requires 'shared' module)"}}
        dashboard = await enhanced_orchestrator.get_incident_dashboard()
        return {"jsonrpc": "2.0", "id": req.id, "result": dashboard}
    
    if req.method == "incidents.resolve":
        if not HAS_ENHANCED_ORCHESTRATOR:
            return {"jsonrpc": "2.0", "id": req.id, "error": {"code": -32601, "message": "Enhanced RCA orchestrator not available (requires 'shared' module)"}}
        params = req.params or {}
        incident_id = params.get("incident_id")
        resolution_notes = params.get("notes", "")
        if incident_id:
            await enhanced_orchestrator.incident_manager.resolve_incident(incident_id, resolution_notes)
            return {"jsonrpc": "2.0", "id": req.id, "result": {"status": "resolved", "incident_id": incident_id}}
        else:
            return {"jsonrpc": "2.0", "id": req.id, "error": {"code": -32602, "message": "incident_id parameter required"}}
    
    # Generic fallback for any unrecognized method - try to process as message
    if req.method not in ["health.check", "a2a.describe", "agent.execute", "ping", "agent.info", "agent.capabilities", "agent.status"]:
        print(f"[INFO] Attempting to process unknown method '{req.method}' as message")
        params = req.params or {}
        
        # Try to extract message content from various possible parameter structures
        message_content = None
        if isinstance(params, dict):
            message_content = params.get("message", params.get("content", params.get("text", params.get("input", params))))
        elif isinstance(params, str):
            message_content = params
        elif isinstance(params, list) and len(params) > 0:
            message_content = params[0]
        
        if message_content:
            # Format response according to A2A inspector SendMessageResponse schema
            message_id = str(uuid.uuid4())
            task_id = str(uuid.uuid4())
            context_id = str(uuid.uuid4())
            
            try:
                # Try orchestrator first, fallback to simple response
                if isinstance(message_content, str):
                    orchestrator_input = {"message": message_content, "method": req.method}
                elif isinstance(message_content, dict):
                    orchestrator_input = {**message_content, "method": req.method}
                else:
                    orchestrator_input = {"input": str(message_content), "method": req.method}
                    
                result = await orch.run(orchestrator_input)
                response_content = str(result.get("output", result)) if isinstance(result, dict) else str(result)
            except Exception as e:
                # Fallback to simple response if orchestrator fails
                print(f"[WARN] Orchestrator failed for method '{req.method}', using fallback: {str(e)}")
                response_content = f"Super agent processed method '{req.method}' with content: {message_content}. Orchestrator temporarily unavailable."
            
            return {"jsonrpc": "2.0", "id": req.id, "result": {
                "id": task_id,
                "contextId": context_id,
                "status": {
                    "state": "completed",
                    "progress": 100,
                    "message": {
                        "messageId": str(uuid.uuid4()),
                        "role": "agent",
                        "parts": [
                            {
                                "type": "text",
                                "text": f"Processed method '{req.method}' as super agent message"
                            }
                        ]
                    }
                },
                "messageId": message_id,
                "role": "agent",
                "parts": [
                    {
                        "type": "text",
                        "text": response_content
                    }
                ]
            }}
    
    # Log unknown methods for debugging
    print(f"[ERROR] Unknown method: {req.method} with params: {req.params}")
    return {"jsonrpc": "2.0", "id": req.id, "error": {"code": -32601, "message": f"Method '{req.method}' not found"}}


# =============================================================================
# Gateway: serve the super-agent app under SUB_PATH (default /sub-travel-payment)
# =============================================================================
app = FastAPI(
    title="PHTN.AI Super-Agent Framework",
    description=f"Gateway — open docs at {SUB_PATH}/docs. RPC and APIs under {SUB_PATH}.",
    version="1.0.0",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)


@app.get("/health", include_in_schema=False)
async def root_health():
    """Load balancers often probe GET /health at site root."""
    return {
        "status": "healthy",
        "agent": "payment_agent",
        "pci_compliant": True,
        "api_base": SUB_PATH,
        "@timestamp": datetime.utcnow().isoformat(),
    }


@app.get("/", include_in_schema=False)
async def gateway_root():
    return RedirectResponse(url=f"{SUB_PATH}/docs", status_code=307)


@app.get(SUB_PATH, include_in_schema=False)
@app.get(f"{SUB_PATH}/", include_in_schema=False)
async def gateway_subpath_to_docs():
    return RedirectResponse(url=f"{SUB_PATH}/docs", status_code=307)


app.mount(SUB_PATH, payment_api)


# =============================================================================
# Run the application directly
# =============================================================================
# This allows running the app with: python app.py
# It will start on port 8080 by default
# =============================================================================
if __name__ == "__main__":
    import uvicorn
    
    # Get port from environment or default to 8080
    port = int(os.getenv("PORT", 8080))
    host = os.getenv("HOST", "0.0.0.0")
    
    print("=" * 60)
    print("🚀 Starting PHTN.AI Super-Agent Framework")
    print(f"📍 Server will be available at: http://{host}:{port}")
    print(f"🔗 API Documentation: http://{host}:{port}{SUB_PATH}/docs")
    print(f"💚 Health (root probe): http://{host}:{port}/health")
    print(f"💚 Health (readiness): http://{host}:{port}{SUB_PATH}/health/ready")
    print("=" * 60)
    print()
    
    # Start uvicorn with performance optimizations
    uvicorn.run(
        "app:app",
        host=host,
        port=port,
        loop="uvloop",
        http="httptools",
        log_level="info",
        access_log=True
    )
