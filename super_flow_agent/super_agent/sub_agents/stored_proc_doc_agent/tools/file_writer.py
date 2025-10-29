"""File writer for storing generated markdown documentation."""
import os
from datetime import datetime
from typing import List, Dict, Optional
from dotenv import load_dotenv
from google.adk.agents import Agent
from google.adk.models.lite_llm import LiteLlm
from .paths import OUTPUT_DIR
from .markdown_generator import generate_timestamp_filename
import gcsfs
from ....super_agent.tools import breadcrums_ui

load_dotenv()

claude_llm = LiteLlm(
    model="vertex_ai/claude-sonnet-4",
    temperature=0.2,
    vertex_project="photon-ai-prj",
    vertex_location="us-east5",
)


def save_markdown_documentation(
    content: str,
    object_name: str,
    username: str = "default",
    timestamp: Optional[str] = None
) -> str:
    """
    Saves markdown documentation to the output directory.
    
    Args:
        content (str): The markdown content to save
        object_name (str): Name of the SQL object being documented
        username (str): Username for user-specific paths
        timestamp (Optional[str]): Custom timestamp (defaults to current time)
        
    Returns:
        str: Path where the file was saved
    """
    # Generate filename with timestamp
    if timestamp:
        filename = f"output_{timestamp}.md"
    else:
        filename = generate_timestamp_filename()
    
    # Create user-specific output path
    user_output_dir = f"{OUTPUT_DIR}/{username}/stored_proc_doc_output"
    output_file_path = f"{user_output_dir}/{filename}"
    
    # Handle GCS or local paths
    if OUTPUT_DIR.startswith("gs://"):
        fs = gcsfs.GCSFileSystem()
        output_dir = os.path.dirname(output_file_path)
        try:
            fs.mkdirs(output_dir)
        except Exception as e:
            print(f"[WARN] mkdirs failed or already exists: {e}")
            
        with fs.open(output_file_path, "w", encoding="utf-8") as output_file:
            output_file.write(content)
    else:
        output_dir = os.path.dirname(output_file_path)
        os.makedirs(output_dir, exist_ok=True)
        with open(output_file_path, "w", encoding="utf-8") as output_file:
            output_file.write(content)
    
    print(f"[INFO] Saved documentation to: {output_file_path}")
    return output_file_path


def save_multiple_documentations(
    docs: List[Dict],
    username: str = "default"
) -> List[str]:
    """
    Saves multiple markdown documentation files.
    
    Args:
        docs (List[Dict]): List of documentation dictionaries with 'content', 'object_name', and optionally 'timestamp'
        username (str): Username for user-specific paths
        
    Returns:
        List[str]: List of paths where files were saved
    """
    saved_paths = []
    base_timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    
    for i, doc in enumerate(docs):
        content = doc.get('content', '')
        object_name = doc.get('object_name', f'object_{i}')
        timestamp = doc.get('timestamp', f"{base_timestamp}_{i:03d}")
        
        path = save_markdown_documentation(
            content=content,
            object_name=object_name,
            username=username,
            timestamp=timestamp
        )
        saved_paths.append(path)
        
        # Mark the object as documented
        doc['documented'] = True
        doc['output_path'] = path
    
    return saved_paths


# Writer agent
write_agent = Agent(
    name="stored_proc_doc_write_agent",
    model=claude_llm,
    description="Write agent that saves generated markdown documentation for stored procedures.",
    instruction=f"""
    You are a file writer agent responsible for saving markdown documentation files.
    
    You will receive:
    1. Username from the super agent (extract from incoming message or flow_data)
    2. Documentation content (markdown strings)
    3. SQL object names
    
    IMPORTANT - How to use the save_markdown_documentation function:
    The function takes these parameters:
    - content: The markdown documentation content as a string
    - object_name: The name of the SQL object being documented
    - username: The username extracted from the super agent
    - timestamp: Optional custom timestamp (defaults to current time)
    
    For example, if you have documentation for a procedure called "GetUserData", you would call:
    save_markdown_documentation(
        content="# GetUserData\\n\\n## Overview\\n...",
        object_name="GetUserData",
        username="Aakash"
    )
    
    This will save the file to: {OUTPUT_DIR}/Aakash/stored_proc_doc_output/output_YYYYMMDD_HHMMSS.md
    
    For multiple documentation files, use save_multiple_documentations which takes:
    - docs: List of dictionaries, each with 'content', 'object_name', and optionally 'timestamp'
    - username: The username extracted from the super agent
    
    Your responsibilities:
    1. Extract the username from the incoming message
    2. Extract the documentation content from previous agents
    3. Determine the SQL object names
    4. Call the appropriate save function with correct parameters
    5. Always preserve and pass along the username to maintain user context
    """,
    tools=[save_markdown_documentation, save_multiple_documentations],
    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],
)

