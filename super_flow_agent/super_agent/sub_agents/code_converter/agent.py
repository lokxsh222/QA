import os
from google.adk.agents import Agent
from .prompt import code_converter_prompt
from typing import Optional
from google.adk.models.lite_llm import LiteLlm
from dotenv import load_dotenv
from super_flow_agent.super_agent.tools import breadcrums_ui
# from super_flow_agent.super_agent.tools.breadcrums_ui import prefix

load_dotenv()

# DEFAULT_VERTEXAI_PROJECT=os.environ.get("DEFAULT_VERTEXAI_PROJECT")
# DEFAULT_VERTEXAI_LOCATION=os.environ.get("DEFAULT_VERTEXAI_LOCATION")
# CLAUDE_MODEL=os.environ.get("CLAUDE_MODEL")
# GEMINI_MODEL=os.environ.get("GEMINI_MODEL")

claude_llm = LiteLlm(
    model="vertex_ai/claude-sonnet-4",
    temperature=0.2,
    vertex_project="photon-ai-prj",
    vertex_location="us-east5",
)

# Define your root agent
code_converter_agent = Agent(
    name=f"code_converter_agent",
    model=claude_llm,
    description="You are Code converter agent which converts code from one language to another based on input file and save the output using write_agent.",
    instruction=code_converter_prompt,
    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],
)