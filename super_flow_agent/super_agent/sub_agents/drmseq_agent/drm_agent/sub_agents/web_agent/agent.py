from google.adk import Agent
from .tools.config import JSON_OUTPUT_PATH, HEADERS, MAX_IMAGES
from .tools.crawl import web_face_crawler
from .prompt import INSTRUCTION
from .tools.crawl import save_json_output
from google.adk.models.lite_llm import LiteLlm

claude_llm = LiteLlm(
    model="vertex_ai/claude-sonnet-4",
    temperature=0.2,
    vertex_project="photon-ai-prj",
    vertex_location="us-east5",
)

# GEMINI_MODEL="gemini-2.5-flash-preview-05-20"

root_agent = Agent(
    name="web_agent",
    model=claude_llm,
    description="Crawls the web_url page given by the user and saves one image URL with a human face per product id to webagent.json.",
    instruction=INSTRUCTION,
    tools=[web_face_crawler]
)


web_agent = root_agent

