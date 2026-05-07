# from google.adk.agents import Agent
# import json
# import os
# from .breadcrums_ui import flow_bread_crums
# from google.adk.models.lite_llm import LiteLlm
# from dotenv import load_dotenv

# load_dotenv()

# DEFAULT_VERTEXAI_PROJECT=os.getenv("DEFAULT_VERTEXAI_PROJECT")
# DEFAULT_VERTEXAI_LOCATION=os.getenv("DEFAULT_VERTEXAI_LOCATION")
# CLAUDE_MODEL=os.getenv("CLAUDE_MODEL")

# claude_llm = LiteLlm(
#     model=CLAUDE_MODEL,
#     vertex_project=DEFAULT_VERTEXAI_PROJECT,
#     vertex_location=DEFAULT_VERTEXAI_LOCATION,
# )

# def source_file_reader() -> str:
#     base_dir = os.path.dirname(os.path.abspath(__file__))
#     file_path = os.path.join(base_dir, "jira.json")
#     with open(file_path, "r") as f:
#         issues = json.load(f).get("issues", [])
#         stories = []
#         if issues and isinstance(issues, list):
#             for issue in issues:
#                 story_key = issue.get("key", "")
#                 story_description = issue.get("description", "")
#                 stories.append({"key": story_key, "description": story_description})
#             return json.dumps(stories)
#         else:
#             return json.dumps([])

# # Call your existing function
# stories_json = source_file_reader()

# # Parse the JSON string to a Python list
# stories = json.loads(stories_json)

# # Extract the list of story keys
# list_of_story_keys = [story["key"] for story in stories]

# qe_read_agent=Agent(
#     name="qe_read_agent",
#     model=claude_llm,
#     description="Read the content of a file",
#     instruction="Read the content of a jira.json located in same directory and use tools source_file_reader to read the content of the jira file and return the content to the next agent in the pipeline.",
#     tools=[source_file_reader],
#     before_agent_callback=[flow_bread_crums],
# )