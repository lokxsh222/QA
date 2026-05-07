# Quick Start Guide - Stored Procedure Documentation Agent

## 🚀 Fastest Way to Run

### Step 1: Set Environment Variables

For **PowerShell**:
```powershell
$env:DEFAULT_VERTEXAI_PROJECT="photon-ai-prj"
$env:DEFAULT_VERTEXAI_LOCATION="us-central1"
$env:STAGING_BUCKET="gs://photonaipro"
$env:OPENAI_API_KEY="your-openai-api-key-here"
```

For **Command Prompt (cmd)**:
```cmd
set DEFAULT_VERTEXAI_PROJECT=photon-ai-prj
set DEFAULT_VERTEXAI_LOCATION=us-central1
set STAGING_BUCKET=gs://photonaipro
set OPENAI_API_KEY=your-openai-api-key-here
```

### Step 2: Deploy the Agent

```powershell
cd C:\Users\surya_pr\Desktop\phtn_ai\agents\phtnai-agents
python deploy_agent.py
```

**Expected Output:**
```
DEBUG: DEFAULT_VERTEXAI_PROJECT: photon-ai-prj
DEBUG: DEFAULT_VERTEXAI_LOCATION: us-central1
...
Deployment successful! Agent ID: projects/.../locations/.../agents/...
```

**Save the Agent ID** - you'll need it to run conversations!

### Step 3: Run a Conversation

#### Option A: Via Vertex AI Console (Easiest)
1. Go to https://console.cloud.google.com/
2. Navigate to **Vertex AI** → **Agent Builder**
3. Find your deployed agent (look for "2107 Demo Agent...")
4. Click **"Test in Chat"** or **"Start Conversation"**
5. Follow the conversation flow below

#### Option B: Via Python Script
Use the example script in `stored_proc_doc_agent/example_run_stored_proc_agent.py`

#### Option C: Direct Python Code
```python
from vertexai import agent_engines
import vertexai

vertexai.init(
    project="photon-ai-prj",
    location="us-central1",
    staging_bucket="gs://photonaipro"
)

# Use your Agent ID from deployment
agent = agent_engines.get("your-agent-id-from-deployment")

# Start conversation
response = agent.send_message("user : Alice")
print(response)

response = agent.send_message(
    "I need to convert SQL stored procedures from Wynn database repositories "
    "into documentation. This is for Wynn - Stored Procedure to Document Conversion project."
)
print(response)
```

## 📝 Conversation Flow

When you start chatting with the agent, here's what to expect:

### Message 1: Username
```
user : YourName
```
Response: "Hello YourName, I'll be your assistant today. Let's start with the job description..."

### Message 2: Job Description  
**IMPORTANT:** Mention "Wynn" and "stored procedure documentation"
```
I need to convert SQL stored procedures from Wynn database repositories 
into comprehensive documentation. This is for the Wynn - Stored Procedure to Document Conversion project.
```

### Message 3: Skills
```
SQL parsing, Python programming, markdown generation, documentation writing
```

### Message 4: Training
```
Training on SQL syntax variations and documentation standards
```

### Message 5: Job Tasks
```
Download SQL files from GitHub, parse stored procedures, generate markdown documentation, 
validate output, save files with timestamps
```

### Message 6: GitHub URL (when asked)
```
https://github.com/HariSekhon/SQL-scripts.git
```
Or say: "use default"

## ✅ Success Indicators

After the conversation, you should see:
- Agent downloads the GitHub repository
- Processes SQL files
- Generates markdown documentation
- Validation results
- Output location: `gs://codestorage-development/Demo_Output/[YourUsername]/stored_proc_doc_output/`

## 🐛 Troubleshooting

### Issue: Deployment fails
- Check your Google Cloud credentials are configured
- Verify environment variables are set correctly
- Ensure you have Vertex AI API enabled in GCP

### Issue: Agent doesn't recognize "stored procedure" use case
- Make sure to mention **"Wynn"** organization name
- Use keywords: **"stored procedure documentation"** or **"SQL to documentation"**
- Mention: **"Wynn - Stored Procedure to Document Conversion"**

### Issue: Can't find output files
- Check GCS bucket permissions
- Verify username was provided correctly
- Look in: `gs://codestorage-development/Demo_Output/[username]/stored_proc_doc_output/`

## 📚 More Details

For comprehensive documentation, see:
- `super_flow_agent/super_agent/sub_agents/stored_proc_doc_agent/RUN_STORED_PROC_AGENT.md`
- `super_flow_agent/super_agent/sub_agents/stored_proc_doc_agent/AGENT_EXECUTION_SUMMARY.md`

