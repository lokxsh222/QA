"""
Example script showing how to invoke the Stored Procedure Documentation Agent.

This demonstrates programmatic usage of the agent.
"""

import os
import sys
import vertexai
from vertexai import agent_engines

# Add project root to path (4 levels up from this file: stored_proc_doc_agent -> sub_agents -> super_agent -> super_flow_agent -> root)
_project_root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
if _project_root not in sys.path:
    sys.path.insert(0, _project_root)

from super_flow_agent.agent import super_flow_agent

# Initialize Vertex AI (if using remote deployment)
PROJECT = os.environ.get("DEFAULT_VERTEXAI_PROJECT", "photon-ai-prj")
LOCATION = os.environ.get("DEFAULT_VERTEXAI_LOCATION", "us-central1")
STAGING_BUCKET = os.environ.get("STAGING_BUCKET", "gs://photonaipro")

vertexai.init(
    project=PROJECT,
    location=LOCATION,
    staging_bucket=STAGING_BUCKET,
)

def run_stored_proc_documentation_conversation():
    """
    Example conversation flow for stored procedure documentation.
    """
    
    # Option 1: If agent is already deployed, get the remote agent
    # agent_id = "your-deployed-agent-id"  # Replace with actual ID
    # agent = agent_engines.get(agent_id)
    
    # Option 2: Use local agent (requires proper setup)
    agent = super_flow_agent
    
    # Conversation messages
    messages = [
        # Step 1: Provide username
        "user : Alice",
        
        # Step 2: Answer job description (IMPORTANT: mention "Wynn" and "stored procedure documentation")
        "I need to convert SQL stored procedures from our Wynn database repositories "
        "into comprehensive documentation. The job involves parsing SQL files from GitHub "
        "and generating structured markdown documentation. This is for the Wynn - Stored Procedure to Document Conversion project.",
        
        # Step 3: Answer skills question
        "SQL parsing, Python programming, markdown generation, documentation writing, "
        "understanding of stored procedures and database systems",
        
        # Step 4: Answer training question
        "Training will be provided on SQL syntax variations, documentation standards, "
        "and the specific tools used for conversion",
        
        # Step 5: Answer job execution question
        "The job involves: 1) Downloading SQL files from GitHub repositories, "
        "2) Parsing SQL syntax to identify stored procedures, functions, and views, "
        "3) Extracting parameters and logic, 4) Generating markdown documentation, "
        "5) Validating the output, and 6) Saving files with timestamps",
        
        # Step 6: Provide GitHub URL (or let agent use default)
        "Please use the default test repository: https://github.com/HariSekhon/SQL-scripts.git"
    ]
    
    print("Starting conversation with Stored Procedure Documentation Agent...\n")
    
    # Send messages sequentially
    for i, message in enumerate(messages, 1):
        print(f"[Step {i}] Sending: {message[:100]}...")
        
        try:
            # If using remote agent:
            # response = agent.send_message(message)
            
            # If using local agent (example - actual implementation may vary):
            # response = agent.run(message)
            
            print(f"Response received (response handling depends on agent implementation)")
            print("-" * 60)
            
        except Exception as e:
            print(f"Error at step {i}: {e}")
            break
    
    print("\nConversation complete! Check output directory for generated documentation.")
    print(f"Output location: gs://codestorage-development/Demo_Output/Alice/stored_proc_doc_output/")


def deploy_first_then_run():
    """
    First deploy the agent, then run it.
    """
    # Import from project root (deploy_agent.py is in the root directory)
    import sys
    import os
    _project_root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..', '..'))
    if _project_root not in sys.path:
        sys.path.insert(0, _project_root)
    from deploy_agent import remote_agent
    
    # After deployment, you'll get an agent_id
    # Use that ID to get the agent
    agent = agent_engines.get(remote_agent.name if hasattr(remote_agent, 'name') else "agent-id")
    
    # Now run the conversation
    run_stored_proc_documentation_conversation()


if __name__ == "__main__":
    print("=" * 60)
    print("Stored Procedure Documentation Agent - Example Usage")
    print("=" * 60)
    print("\nNote: This is an example script. Actual implementation depends on:")
    print("1. Whether agent is deployed remotely or running locally")
    print("2. The specific API methods available for your agent setup")
    print("\nFor detailed instructions, see RUN_STORED_PROC_AGENT.md\n")
    
    # Uncomment to run:
    # run_stored_proc_documentation_conversation()

