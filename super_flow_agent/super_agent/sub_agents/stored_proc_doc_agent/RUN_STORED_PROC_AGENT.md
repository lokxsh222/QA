# How to Run the Stored Procedure Documentation Agent

## Overview
The Stored Procedure Documentation Agent converts SQL stored procedures from GitHub repositories into structured markdown documentation.

## Prerequisites

1. **Environment Setup**
   - Python 3.8+
   - Required packages installed (see `requirements.txt`)
   - Google Cloud Platform credentials configured
   - Environment variables set:
     - `DEFAULT_VERTEXAI_PROJECT` (default: "photon-ai-prj")
     - `DEFAULT_VERTEXAI_LOCATION` (default: "us-central1")
     - `OPENAI_API_KEY` (for the super_flow_agent)
     - `STAGING_BUCKET` (for Vertex AI, default: "gs://photonaipro")

2. **GCS Bucket Access**
   - Ensure you have access to:
     - Input bucket: `gs://codestorage-development/PhotonAI_Agents/input_folder`
     - Output bucket: `gs://codestorage-development/Demo_Output`

## Method 1: Deploy and Run via Vertex AI Agent Engines (Recommended)

### Step 1: Deploy the Agent

```bash
# Navigate to the project directory
cd phtnai-agents

# Set environment variables (if not already set)
export DEFAULT_VERTEXAI_PROJECT="photon-ai-prj"
export DEFAULT_VERTEXAI_LOCATION="us-central1"
export STAGING_BUCKET="gs://photonaipro"
export OPENAI_API_KEY="your-openai-api-key"

# Deploy the agent
python deploy_agent.py
```

This will:
- Deploy the `super_flow_agent` to Vertex AI
- Create a remote agent that can be invoked via Vertex AI interfaces
- Return an Agent ID that you can use to run conversations

### Step 2: Invoke the Agent

Once deployed, you can invoke the agent using one of these methods:

#### Option A: Via Vertex AI Console
1. Go to Google Cloud Console → Vertex AI → Agent Builder
2. Find your deployed agent
3. Open the agent and start a conversation
4. Follow the conversation flow below

#### Option B: Via API/Python Code
```python
from vertexai import agent_engines
import vertexai

vertexai.init(
    project="photon-ai-prj",
    location="us-central1",
    staging_bucket="gs://photonaipro"
)

# Get your agent (use the ID from deployment)
agent = agent_engines.get("your-agent-id")

# Start a conversation
response = agent.send_message(
    "user : John\n"
    "I need help with converting SQL stored procedures to documentation."
)
```

## Method 2: Run Locally (For Testing)

If you want to test locally before deploying:

```python
from super_flow_agent.agent import super_flow_agent

# Initialize the agent locally
# Note: This may require Vertex AI setup even for local testing
agent = super_flow_agent
```

## Conversation Flow

The agent follows this specific conversation flow:

### Step 1: Provide Username
```
user : [YourUsername]
```
Example: `user : John`

The agent will acknowledge: "Hello [username], I'll be your assistant today."

### Step 2: Answer 4 Questions

The agent will ask you 4 questions in sequence:

1. **Job Description**
   - Question: "Let's start with the job description. Could you describe the role and its primary objectives?"
   - **Important**: In your answer, mention:
     - Organization name: "Wynn" (or your organization)
     - Use case: "stored procedure documentation" or "SQL to documentation" or "Wynn - Stored Procedure to Document Conversion"

2. **Required Skills**
   - Question: "What key skills are required for this role?"
   - Answer with relevant skills

3. **Training Details**
   - Question: "What kind of training will be provided for this role?"
   - Answer with training information

4. **Job Execution**
   - Question: "Could you describe the actual job tasks and responsibilities to be performed?"
   - Answer with task details

### Step 3: Provide GitHub URL

After the agent processes your answers and identifies the use case, it will ask:
- "Please provide the GitHub repository URL containing SQL files"
- You can provide a URL like: `https://github.com/HariSekhon/SQL-scripts.git`
- Or say "use default" to use the test repository: `https://github.com/HariSekhon/SQL-scripts.git`

### Step 4: Agent Processing

The agent will automatically:
1. Download SQL files from the GitHub repository
2. Parse SQL syntax to identify stored procedures, functions, and views
3. Generate markdown documentation for each SQL object
4. Validate the generated documentation
5. Save all documentation files with timestamp naming

### Step 5: Access Outputs

Documentation files will be saved in:
```
gs://codestorage-development/Demo_Output/{username}/stored_proc_doc_output/
```

Files are named: `output_YYYYMMDD_HHMMSS.md`

## Example Conversation

Here's a complete example:

```
User: user : Alice

Agent: Hello Alice, I'll be your assistant today.
       Let's start with the job description. Could you describe the role and its primary objectives?

User: I need to convert SQL stored procedures from our Wynn database to documentation. 
      The role involves parsing SQL files from a GitHub repository and generating markdown docs.

Agent: Thank you for that information. What key skills are required for this role?

User: SQL parsing, markdown generation, documentation writing

Agent: Acknowledged. What kind of training will be provided for this role?

User: Training on SQL syntax and documentation standards

Agent: Acknowledged. Could you describe the actual job tasks and responsibilities to be performed?

User: Parse SQL stored procedures, functions, and views. Generate comprehensive documentation 
      with parameters, logic, and examples.

Agent: [Processes and identifies "Wynn" and "stored procedure documentation" use case]
        Please provide the GitHub repository URL containing SQL files, or say "use default"

User: https://github.com/HariSekhon/SQL-scripts.git

Agent: [Downloads repository, parses SQL, generates documentation, validates output]
        Process complete! Documentation saved to: 
        gs://codestorage-development/Demo_Output/Alice/stored_proc_doc_output/
```

## Troubleshooting

### Common Issues

1. **Agent doesn't recognize stored procedure use case**
   - Make sure to mention keywords in Step 1:
     - "stored procedure documentation"
     - "SQL to documentation"
     - "Wynn - Stored Procedure to Document Conversion"
   - Or mention "Wynn" organization name

2. **GitHub download fails**
   - Check repository URL is accessible
   - Ensure repository is public or you have access credentials configured
   - Verify GitHub token in `github_pull_push.py` if using private repos

3. **No SQL files found**
   - Ensure the repository contains `.sql`, `.prc`, `.sp`, `.pkg`, or `.pls` files
   - Check that files are in the repository structure (not just in subdirectories)

4. **Output not saved**
   - Verify GCS bucket permissions
   - Check `STORED_PROC_OUTPUT_DIR` environment variable
   - Ensure username is properly passed through the flow

### Environment Variables Reference

```bash
# Required
export DEFAULT_VERTEXAI_PROJECT="photon-ai-prj"
export DEFAULT_VERTEXAI_LOCATION="us-central1"  # or us-east5
export STAGING_BUCKET="gs://photonaipro"
export OPENAI_API_KEY="sk-..."

# Optional (with defaults)
export STORED_PROC_INPUT_DIR="gs://codestorage-development/PhotonAI_Agents/input_folder"
export STORED_PROC_OUTPUT_DIR="gs://codestorage-development/Demo_Output"
```

## Direct Use Case Trigger (Alternative)

If the agent is already running and you want to directly trigger the stored procedure documentation flow without going through all 4 questions, you can mention:

```
"I need to convert SQL stored procedures to documentation for Wynn. 
Please use the default GitHub repository: https://github.com/HariSekhon/SQL-scripts.git"
```

The agent should recognize this and route directly to the `stored_proc_doc_sequence`.

## Output Structure

Each generated markdown file contains:
- **Title** - SQL object name
- **Type** - procedure, function, or view
- **Source File** - Original SQL file
- **Overview** - Description
- **Parameters Table** - All parameters with types, directions, defaults
- **Return Value** - For functions
- **Logic and Implementation** - SQL body with analysis
- **Example Usage** - Sample code
- **Dependencies** - Tables and procedures used
- **Notes** - Additional information

A summary report is also generated listing all documented objects and validation results.

## Support

For issues or questions:
1. Check agent logs in Vertex AI Console
2. Review GCS bucket for output files
3. Check breadcrumbs tracking in agent responses for execution flow

