from google.adk import Agent
from .tools.main_comp import compliance_report_agent
from .tools.paths import GEMINI_MODEL
from .prompt import INSTRUCTION


root_agent = Agent(
    name="compliance_report_agent",
    model="gemini-2.5-flash-preview-05-20",
    description="Creates a compliance report with contract fields as rows and contract files as columns.",
    instruction=INSTRUCTION,
    tools=[compliance_report_agent]
)

compliance_agent = root_agent

