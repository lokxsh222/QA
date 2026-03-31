"""
Local launcher: starts all 10 real S2J sub-agents + super agent in a single process.
Run with: python3 start_all_local.py
"""
import sys, os, threading, time, importlib, signal, json
from pathlib import Path

os.chdir(Path(__file__).parent.resolve())

# Load .env
if os.path.exists(".env"):
    with open(".env") as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip("'\""))

S2J_DIR = Path("phtnai-sub-agents/sub-agents/s2j").resolve()
if str(S2J_DIR) not in sys.path:
    sys.path.insert(0, str(S2J_DIR))

AGENTS = [
    ("smalltalk_analyzer_agent", 8011),
    ("type_inference_agent", 8012),
    ("code_transformation_agent", 8013),
    ("framework_platform_agent", 8014),
    ("test_conversion_agent", 8015),
    ("validation_fix_agent", 8016),
    ("ui_analyzer_agent", 8017),
    ("react_generator_agent", 8018),
    ("sql_analyzer_agent", 8019),
    ("mongodb_migrator_agent", 8020),
]

started = []

def start_sub_agent(agent_name, port):
    agent_dir = S2J_DIR / agent_name
    config_path = agent_dir / ".phtnai" / "PHTN-AGENT.json"
    try:
        os.environ["AGENT_PORT"] = str(port)
        api_mod = importlib.import_module(f"{agent_name}.api")
        config_loader_mod = importlib.import_module(f"{agent_name}.core.config_loader")
        agent_mod = importlib.import_module(f"{agent_name}.core.agent")
        loader = config_loader_mod.ConfigLoader(phtnai_dir=config_path.parent)
        config = loader.load_agent_config(config_path)
        agent = agent_mod.Agent(config=config)
        app = api_mod.create_app(title=config.name, version=config.version, debug=False)
        app.state.agent = agent
        app.state.config = config
        with open(config_path) as f:
            agent_json = json.load(f)
        phtn_id = f"{agent_json.get('tenant','c1b')}|{agent_json.get('agent_id','')}"
        app.state.phtn_agent_id = phtn_id
        import uvicorn
        uvicorn.run(app, host="0.0.0.0", port=port, log_level="error")
    except Exception as e:
        print(f"  FAIL {agent_name}:{port} => {e}", flush=True)

def start_super_agent():
    try:
        import uvicorn
        sys.path.insert(0, str(Path.cwd()))
        from app import app
        uvicorn.run(app, host="0.0.0.0", port=8765, log_level="warning")
    except Exception as e:
        print(f"  FAIL super_agent:8765 => {e}", flush=True)

print("=" * 60, flush=True)
print("  PHTN.AI S2J Full Stack Launcher", flush=True)
print("=" * 60, flush=True)

# Start sub-agents
for agent_name, port in AGENTS:
    t = threading.Thread(target=start_sub_agent, args=(agent_name, port), daemon=True)
    t.start()
    started.append((agent_name, port))
    time.sleep(0.3)

print(f"  Started {len(started)} sub-agents (8011-8020)", flush=True)
time.sleep(5)

# Start super agent
t = threading.Thread(target=start_super_agent, daemon=True)
t.start()
print("  Started super agent orchestrator (8765)", flush=True)
time.sleep(8)

# Health checks
import httpx
print("\n=== HEALTH STATUS ===", flush=True)
healthy_count = 0
for agent_name, port in AGENTS:
    try:
        r = httpx.get(f"http://localhost:{port}/health", timeout=3)
        if r.status_code == 200:
            print(f"  ✅ :{port}  {agent_name}", flush=True)
            healthy_count += 1
        else:
            print(f"  ❌ :{port}  {agent_name} (HTTP {r.status_code})", flush=True)
    except Exception as e:
        print(f"  ❌ :{port}  {agent_name} ({e})", flush=True)

# Super agent
try:
    r = httpx.get(f"http://localhost:8765/docs", timeout=5)
    if r.status_code == 200:
        print(f"  ✅ :8765  super_agent_orchestrator", flush=True)
        healthy_count += 1
    else:
        print(f"  ❌ :8765  super_agent_orchestrator (HTTP {r.status_code})", flush=True)
except Exception as e:
    print(f"  ❌ :8765  super_agent_orchestrator ({e})", flush=True)

print(f"\n{healthy_count}/11 services healthy", flush=True)
print("ALL_SERVICES_READY", flush=True)

# Keep alive forever
try:
    while True:
        time.sleep(60)
except KeyboardInterrupt:
    print("\nShutting down...", flush=True)
