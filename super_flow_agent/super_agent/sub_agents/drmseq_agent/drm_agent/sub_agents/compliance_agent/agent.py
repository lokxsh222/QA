from google.adk import Agent
from .tools.main_comp import compliance_report_agent
# from .tools.paths import GEMINI_MODEL
from .prompt import INSTRUCTION

from google.adk.models.lite_llm import LiteLlm

claude_llm = LiteLlm(
    model="vertex_ai/claude-sonnet-4",
    temperature=0.2,
    vertex_project="photon-ai-prj",
    vertex_location="us-east5",
)

root_agent = Agent(
    name="compliance_report_agent",
    model=claude_llm,
    description="Creates a compliance report with contract fields as rows and contract files as columns.",
    instruction=INSTRUCTION,
    tools=[compliance_report_agent]
)

compliance_agent = root_agent

