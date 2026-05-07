# PHTN.AI Sub-Agents

This directory contains the sub-agents for the PHTN.AI framework, implementing the agents defined in `PHTN-SCHEMA.json`.

## 📦 Sub-Agents

### 1. Data Fetcher Agent (Port 5002)
- **Purpose**: Fetches raw data from external sources
- **Type**: RETRIEVER
- **Runs**: In PARALLEL with Data Validator Agent
- **Endpoint**: `http://localhost:5002`
- **A2A Card**: `http://localhost:5002/.well-known/agent-card.json`

**Capabilities**:
- Data retrieval from APIs
- API integration
- Data extraction

**Input**:
```json
{
  "query": "search term",
  "source": "api_v1"
}
```

**Output**:
```json
{
  "data": [...],
  "count": 3,
  "timestamp": "2025-12-24T...",
  "status": "success"
}
```

---

### 2. Data Validator Agent (Port 5003)
- **Purpose**: Validates input data and checks business rules
- **Type**: VALIDATOR
- **Runs**: In PARALLEL with Data Fetcher Agent
- **Endpoint**: `http://localhost:5003`
- **A2A Card**: `http://localhost:5003/.well-known/agent-card.json`

**Capabilities**:
- Schema validation
- Business rules checking
- Data quality assessment

**Input**:
```json
{
  "query": "search term",
  "rules": ["min_length", "no_special_chars"]
}
```

**Output**:
```json
{
  "valid": true,
  "errors": [],
  "warnings": [],
  "quality_score": 90,
  "status": "passed"
}
```

---

### 3. Data Processor Agent (Port 5004)
- **Purpose**: Processes and transforms data from both fetcher and validator
- **Type**: TRANSFORMER
- **Runs**: SEQUENTIALLY after parallel group completes
- **Endpoint**: `http://localhost:5004`
- **A2A Card**: `http://localhost:5004/.well-known/agent-card.json`

**Capabilities**:
- Data transformation
- Data enrichment
- Data aggregation
- Result generation

**Input** (receives combined output from parallel agents):
```json
{
  "data": [...],              // From fetcher
  "validation_result": {...}, // From validator
  "query": "search term"
}
```

**Output**:
```json
{
  "processed_data": [...],
  "summary": {...},
  "recommendations": [...],
  "status": "SUCCESS"
}
```

---

## 🚀 Quick Start

### Start All Sub-Agents
```bash
cd phtnai-sub-agents
./start_all.sh
```

### Check Status
```bash
./status.sh
```

### Stop All Sub-Agents
```bash
./stop_all.sh
```

### View Logs
```bash
# Data Fetcher
tail -f logs/data_fetcher_agent.log

# Data Validator
tail -f logs/data_validator_agent.log

# Data Processor
tail -f logs/data_processor_agent.log
```

---

## 📊 Workflow

```
START
  ↓
PARALLEL GROUP (BROADCAST)
  ├─→ Data Fetcher Agent (5002)    ║
  └─→ Data Validator Agent (5003)  ║ Execute CONCURRENTLY
       ↓ (GATHER - merge results)
Data Processor Agent (5004) - Sequential
  ↓
END
```

**Execution Time**:
- Sequential: ~33s (10s + 8s + 15s)
- Parallel: ~25s (10s max + 15s)
- **Speedup: 24% faster!** ⚡

---

## 🔧 Manual Start (Individual Agents)

### Data Fetcher Agent
```bash
cd sub-agents/data_fetcher_agent
python3 app.py
```

### Data Validator Agent
```bash
cd sub-agents/data_validator_agent
python3 app.py
```

### Data Processor Agent
```bash
cd sub-agents/data_processor_agent
python3 app.py
```

---

## 🧪 Testing

### Test Data Fetcher Agent
```bash
curl -X POST http://localhost:5002/rpc \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "method": "agent.execute",
    "params": {
      "input": {
        "query": "machine learning",
        "source": "api_v1"
      },
      "context": {}
    },
    "id": 1
  }'
```

### Test Data Validator Agent
```bash
curl -X POST http://localhost:5003/rpc \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "method": "agent.execute",
    "params": {
      "input": {
        "query": "machine learning",
        "rules": ["min_length", "no_special_chars"]
      },
      "context": {}
    },
    "id": 1
  }'
```

### Test Data Processor Agent
```bash
curl -X POST http://localhost:5004/rpc \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "method": "agent.execute",
    "params": {
      "input": {
        "data": [{"id": 1, "title": "Test"}],
        "validation_result": {"valid": true, "quality_score": 90},
        "query": "test"
      },
      "context": {}
    },
    "id": 1
  }'
```

### Check Health
```bash
# All agents
curl http://localhost:5002/health
curl http://localhost:5003/health
curl http://localhost:5004/health
```

### Get Agent Cards
```bash
# All agents
curl http://localhost:5002/.well-known/agent-card.json
curl http://localhost:5003/.well-known/agent-card.json
curl http://localhost:5004/.well-known/agent-card.json
```

---

## 📁 Directory Structure

```
phtnai-sub-agents/
├── sub-agents/
│   ├── data_fetcher_agent/
│   │   ├── __init__.py
│   │   ├── agent.py          ← Agent logic
│   │   ├── app.py            ← FastAPI app
│   │   └── requirements.txt
│   ├── data_validator_agent/
│   │   ├── __init__.py
│   │   ├── agent.py
│   │   ├── app.py
│   │   └── requirements.txt
│   └── data_processor_agent/
│       ├── __init__.py
│       ├── agent.py
│       ├── app.py
│       └── requirements.txt
├── logs/                     ← Agent logs
│   ├── data_fetcher_agent.log
│   ├── data_validator_agent.log
│   └── data_processor_agent.log
├── start_all.sh              ← Start all agents
├── stop_all.sh               ← Stop all agents
├── status.sh                 ← Check status
└── README.md                 ← This file
```

---

## 🔗 Integration with Super-Agent

These sub-agents are defined in `PHTN-SCHEMA.json` and automatically orchestrated by the super-agent:

```json
{
  "subAgents": [
    {
      "id": "agent-data-fetcher-001",
      "name": "data_fetcher_agent",
      "endpoint": {
        "url": "http://localhost:5002",
        "path": "/rpc"
      }
    },
    {
      "id": "agent-validator-001",
      "name": "data_validator_agent",
      "endpoint": {
        "url": "http://localhost:5003",
        "path": "/rpc"
      }
    },
    {
      "id": "agent-processor-001",
      "name": "data_processor_agent",
      "endpoint": {
        "url": "http://localhost:5004",
        "path": "/rpc"
      }
    }
  ]
}
```

---

## 🎯 A2A JSON-RPC Protocol

All agents implement the A2A (Agent-to-Agent) JSON-RPC 2.0 protocol:

### Supported Methods

1. **`health.check`** - Health check
2. **`a2a.describe`** - Get agent card
3. **`agent.execute`** - Execute agent logic

### Request Format
```json
{
  "jsonrpc": "2.0",
  "method": "agent.execute",
  "params": {
    "input": {...},
    "context": {...}
  },
  "id": 1
}
```

### Response Format
```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "output": {...},
    "context": {...}
  }
}
```

---

## 📝 Requirements

- Python 3.11+
- FastAPI >= 0.104.0
- Uvicorn >= 0.24.0
- Pydantic >= 2.5.0
- httpx >= 0.25.0

### Install Dependencies
```bash
cd sub-agents/data_fetcher_agent
pip install -r requirements.txt

cd ../data_validator_agent
pip install -r requirements.txt

cd ../data_processor_agent
pip install -r requirements.txt
```

---

## 🐛 Troubleshooting

### Agent not starting
```bash
# Check if port is already in use
lsof -i :5002
lsof -i :5003
lsof -i :5004

# Kill process if needed
kill -9 <PID>
```

### Check logs
```bash
# View all logs
tail -f logs/*.log

# View specific agent
tail -f logs/data_fetcher_agent.log
```

### Test connectivity
```bash
# Test if agent is responding
curl http://localhost:5002/
curl http://localhost:5003/
curl http://localhost:5004/
```

---

## 🎉 Summary

✅ **3 sub-agents created**
✅ **A2A JSON-RPC compliant**
✅ **Parallel execution ready**
✅ **Health checks implemented**
✅ **Agent cards available**
✅ **Integrated with super-agent**

**Ready for orchestration!** 🚀

