from google.adk import Agent
from .tools.imageval import imageval_agent
from .tools.paths import GEMINI_MODEL
from .prompt import INSTRUCTION

root_agent = Agent(
    name="imagevalid_agent",
    model="gemini-2.5-flash-preview-05-20",
    description="Matches contract images with webagent image URLs by face similarity using DeepFace (ArcFace, multiple backends, relaxed threshold).",
    instruction=INSTRUCTION,
    tools=[imageval_agent],
)

imagevalid_agent = root_agent