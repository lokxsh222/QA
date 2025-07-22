import os
from google.adk.agents import Agent
# from .breadcrums_ui import prefix
# from . import qe_file_reader
import shutil
from google.adk.models.lite_llm import LiteLlm
from dotenv import load_dotenv
from typing import Union, Optional
from . import jira_story_download
from . import breadcrums_ui
import gcsfs

load_dotenv()

DEFAULT_VERTEXAI_PROJECT=os.environ.get("DEFAULT_VERTEXAI_PROJECT")
DEFAULT_VERTEXAI_LOCATION=os.environ.get("DEFAULT_VERTEXAI_LOCATION")
CLAUDE_MODEL=os.environ.get("CLAUDE_MODEL")
QE_OUTPUT_DIR= "gs://codestorage-development/Demo_Output"
GEMINI_MODEL=os.environ.get("GEMINI_MODEL")

claude_llm = LiteLlm(
    model="vertex_ai/claude-sonnet-4",
    temperature=0.2,
    vertex_project="photon-ai-prj",
    vertex_location="us-east5",
)

def save_output_file(contents: list, file_extension: str, jira_urls: list, output_path: str = "", filenames: Optional[list] = None) -> list:
    output_paths = []
    fs = gcsfs.GCSFileSystem() if QE_OUTPUT_DIR.startswith("gs://") else None

    for i, (content, jira_url) in enumerate(zip(contents, jira_urls)):
        story = jira_story_download.fetch_single_user_story(jira_url)
        story_key = story["key"]
        
        # Use provided output_path if specified, otherwise use default path
        if output_path:
            output_dir = f"{output_path}/{story_key}"
        else:
            output_dir = f"{QE_OUTPUT_DIR}/qe_output/{story_key}"
        
        # Fix: Ensure file extension starts with a dot if not provided
        if not file_extension.startswith('.'):
            file_extension = f".{file_extension}"
        
        # Use provided filename if available, otherwise default to "output"
        filename = "output"
        if filenames and i < len(filenames):
            filename = filenames[i]
            # Remove any extension if present
            if "." in filename:
                filename = filename.split('.')[0]
                
        output_file_path = f"{output_dir}/{filename}{file_extension}"

        # Handle file writing based on path type (GCS or local)
        if output_dir.startswith("gs://"):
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
    You will receive a username from the super agent. You need to use this username in the output path.
    
    To save files, use the save_output_file tool with these parameters:
    - contents: List of content strings to save
    - file_extension: The file extension (like "java", "json", "txt")
    - jira_urls: List of Jira URLs that correspond to each content
    - output_path: Set this to "{QE_OUTPUT_DIR}/<username>/qe_output"
    - filenames: List of filenames to use (like ["arrival", "departure"])
    
    For example, if the username is "Aakash" and you have Java code for an arrival class, you would call:
    save_output_file(
        contents=["public class Arrival {{ ... }}"],
        file_extension="java",
        jira_urls=["https://photon.atlassian.net/browse/P13456-268"],
        output_path="{QE_OUTPUT_DIR}/Aakash/qe_output",
        filenames=["arrival"]
    )
    
    This will save the file at: {QE_OUTPUT_DIR}/Aakash/qe_output/P13456-268/arrival.java
    
    Make sure to:
    1. Extract the username from the incoming message
    2. Use the correct file extension for each content type
    3. Pass meaningful filenames that match the content
    4. Save all content from the previous agent completely
    
    Always preserve and pass along the username in your response to maintain user context.
    """,
    tools=[save_output_file],
    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],
)