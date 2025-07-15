"""Corporate coding solution: provide coding solutions by orchestrating a series of expert subagents."""
from google.adk.agents import Agent
from dotenv import load_dotenv
import os
from .tools import file_loops
from .sub_agents.drmseq_agent.drm_agent.agent import drm_agent
# from openai import AzureOpenAI
from super_flow_agent.super_agent.tools.breadcrums_ui import prefix
from google.adk.models.lite_llm import LiteLlm
from . import prompt
from opentelemetry import trace

import logging
logging.getLogger("opentelemetry").setLevel(logging.CRITICAL)

trace.set_tracer_provider(trace.NoOpTracerProvider())

load_dotenv()

DEFAULT_VERTEXAI_PROJECT=os.environ.get("DEFAULT_VERTEXAI_PROJECT")
DEFAULT_VERTEXAI_LOCATION=os.environ.get("DEFAULT_VERTEXAI_LOCATION")
CLAUDE_MODEL=os.environ.get("CLAUDE_MODEL")
AZURE_OPENAI_ENDPOINT=os.environ.get("AZURE_OPENAI_ENDPOINT")
AZURE_OPENAI_API_VERSION=os.environ.get("AZURE_OPENAI_API_VERSION")
GEMINI_MODEL=os.environ.get("GEMINI_MODEL")

claude_llm = LiteLlm(
    model="vertex_ai/claude-sonnet-4",
    temperature=0.2,
    vertex_project="photon-ai-prj",
    vertex_location="us-east5",
)

# openai_llm = LiteLlm(model=OPENAI_MODEL, api_key=OPENAI_SUBSCRIPTION_KEY)

# domain_prefix = "BOA"

super_agent = Agent(
    name=f"super_agent",
    model=claude_llm,
    description=(
        "guide users through a structured process to receive coding "
        "solutions by orchestrating a series of expert subagents. help them "
        "analyze code requirements, develop implementation strategies, define "
        "execution plans, and evaluate the overall solution."
    ),
    instruction=prompt.super_agent_PROMPT,
    output_key="corporate_coding_solution_output",
    # sub_agents=[file_loops.clean_output_agent, file_loops.code_converter_sequence, file_loops.qe_refinement_loop],
    sub_agents=[file_loops.code_converter_sequence, file_loops.qe_sequence, drm_agent],

)

#root_agent = super_agent