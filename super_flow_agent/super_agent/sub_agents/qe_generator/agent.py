import os
from google.adk.agents import Agent
from .prompt import QE_prompt
from google.adk.models.lite_llm import LiteLlm
from dotenv import load_dotenv
from ....super_agent.tools import breadcrums_ui
# from ....super_agent.tools.breadcrums_ui import prefix

load_dotenv()

DEFAULT_VERTEXAI_PROJECT=os.environ.get("DEFAULT_VERTEXAI_PROJECT")
DEFAULT_VERTEXAI_LOCATION=os.environ.get("DEFAULT_VERTEXAI_LOCATION")
CLAUDE_MODEL=os.environ.get("CLAUDE_MODEL")
GEMINI_MODEL=os.environ.get("GEMINI_MODEL")


claude_llm = LiteLlm(
    model="vertex_ai/claude-sonnet-4",
    temperature=0.2,
    vertex_project="photon-ai-prj",
    vertex_location="us-east5",
)
# Define your root agent
qe_generator_agent = Agent(
    name=f"qe_generator",
    model=claude_llm,
    description="You are QE generator agent which generates QE artifacts based on user stories fetched from jira which user provides through jira url and save the output using {prefix}_qe_write_agent in the current working directory.",
    instruction=QE_prompt,
    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],
)
