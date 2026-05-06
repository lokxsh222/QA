"""Corporate coding solution: provide coding solutions by orchestrating a series of expert subagents."""
from google.adk.agents import Agent
from dotenv import load_dotenv
import os
from .tools import file_loops
# from openai import AzureOpenAI
from .sub_agents.drmseq_agent.drm_agent.agent import drm_agent
from super_flow_agent.super_agent.tools.breadcrums_ui import prefix
from google.adk.models.lite_llm import LiteLlm
from . import prompt
from opentelemetry import trace
from .tools import github_pull_push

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

github_push_agent = Agent(
    name="github_push_agent",
    model=claude_llm,
    description="GitHub pushing agent.",
    instruction=f"""
    You are a GitHub Pushing Agent with expert proficiency in using the `push_changes` tool 
    to commit and push files from the directory: {github_pull_push.CODE_OUTPUT_DIR} 
    to the GitHub repository: {github_pull_push.GITHUB_REPO_URL}.

    Your responsibilities are as follows:

    1. Prompt the user to review the converted code before proceeding.
    2. Wait for explicit user confirmation before pushing changes. 
    - Acceptable confirmations include keywords like: "push", "confirm", "yes", or similar.
    3. If the user confirms, execute the `push_changes` tool to push the changes to the repository.
    4. If the user rejects the changes, do **not** push anything.
    - Politely acknowledge the decision and return control to the main agent, expressing: "Sorry to disappoint."

    **Important:** Do not proceed to any other task or agent until the user either accepts or rejects the changes.
    """,
    tools=[github_pull_push.push_changes],
)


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
    sub_agents=[file_loops.code_converter_sequence, file_loops.qe_sequence, file_loops.stored_proc_doc_sequence, github_push_agent, drm_agent],

)

#root_agent = super_agent