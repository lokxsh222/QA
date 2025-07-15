from google.adk import Agent
from .tools.config import JSON_OUTPUT_PATH, HEADERS, MAX_IMAGES, GEMINI_MODEL
from .tools.crawl import web_face_crawler
from .prompt import INSTRUCTION
from .tools.crawl import save_json_output

root_agent = Agent(
    name="web_agent",
    model="gemini-2.5-flash-preview-05-20",
    description="Crawls a fixed web page and saves one image URL with a human face per product id to webagent.json.",
    instruction=INSTRUCTION,
    tools=[web_face_crawler]
)

web_agent = root_agent