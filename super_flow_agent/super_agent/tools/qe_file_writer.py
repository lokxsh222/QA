import os
from google.adk.agents import Agent
# from .breadcrums_ui import prefix
# from . import qe_file_reader
import shutil
from google.adk.models.lite_llm import LiteLlm
from dotenv import load_dotenv
from . import jira_story_download
from . import breadcrums_ui
import gcsfs

load_dotenv()

DEFAULT_VERTEXAI_PROJECT=os.environ.get("DEFAULT_VERTEXAI_PROJECT")
DEFAULT_VERTEXAI_LOCATION=os.environ.get("DEFAULT_VERTEXAI_LOCATION")
CLAUDE_MODEL=os.environ.get("CLAUDE_MODEL")
QE_OUTPUT_DIR="gs://codestorage-development/PhotonAI_Agents/generated_output/qe_output"
GEMINI_MODEL=os.environ.get("GEMINI_MODEL")

claude_llm = LiteLlm(
    model="vertex_ai/claude-sonnet-4",
    temperature=0.2,
    vertex_project="photon-ai-prj",
    vertex_location="us-east5",
)

def save_output_file(contents: list, file_extension: str, jira_urls: list) -> list:
    output_paths = []
    fs = gcsfs.GCSFileSystem() if QE_OUTPUT_DIR.startswith("gs://") else None

    for content, jira_url in zip(contents, jira_urls):
        story = jira_story_download.fetch_single_user_story(jira_url)
        story_key = story["key"]
        output_dir = f"{QE_OUTPUT_DIR}/{story_key}"
        
        # Fix: Ensure file extension starts with a dot if not provided
        if not file_extension.startswith('.'):
            file_extension = f".{file_extension}"
            
        # Fix: Create proper filename with extension
        output_file_path = f"{output_dir}/output{file_extension}"

        if QE_OUTPUT_DIR.startswith("gs://"):
            # GCS write
            if not fs.exists(output_dir):
                fs.mkdirs(output_dir)
            with fs.open(output_file_path, "w", encoding="utf-8") as output_file:
                output_file.write(content)
        else:
            # Local write
            os.makedirs(output_dir, exist_ok=True)
            with open(output_file_path, "w", encoding="utf-8") as output_file:
                output_file.write(content)
        output_paths.append(output_file_path)
    return output_paths

qe_write_agent=Agent(
    name=f"qe_write_agent",
    model=claude_llm,
    description="Write agent saves the generated output",
    instruction=f"""
    Write the content inside the {QE_OUTPUT_DIR} and save the generated output in .txt, .json, .java files inside the folder 
    and use the tool save_output_file to write the generated content.
    Get the output of the previous agent and save it in the file with the appropriate file extension. You must save the entire file content in the appropriate file.
    For example entire java code in .java file, entire json in .json file, entire text in .txt file. Only pass the content of the files as string to save_output_file.
    """,
    tools=[save_output_file],
    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],
)