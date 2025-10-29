import os
from google.adk.agents import Agent
from .prompt import stored_proc_doc_prompt
from google.adk.models.lite_llm import LiteLlm
from dotenv import load_dotenv
from ....super_agent.tools import breadcrums_ui

load_dotenv()

claude_llm = LiteLlm(
    model="vertex_ai/claude-sonnet-4",
    temperature=0.2,
    vertex_project="photon-ai-prj",
    vertex_location="us-east5",
)

# Define the stored procedure to documentation agent
stored_proc_doc_agent = Agent(
    name=f"stored_proc_doc_agent",
    model=claude_llm,
    description="You are Stored Procedure to Document Conversion Agent which converts SQL stored procedures from GitHub repositories into structured markdown documentation.",
    instruction=stored_proc_doc_prompt,
    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],
)

