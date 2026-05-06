from google.adk import Agent
from .tools.imageval import imageval_agent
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
    name="imagevalid_agent",
    model=claude_llm,
    description="Matches contract images with webagent image URLs by face similarity using DeepFace (ArcFace, multiple backends, relaxed threshold).",
    instruction=INSTRUCTION,
    tools=[imageval_agent],
)

imagevalid_agent = root_agent