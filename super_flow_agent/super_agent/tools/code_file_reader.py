import os
from google.adk.agents import Agent
from typing import Optional
from . import breadcrums_ui
from google.adk.models.lite_llm import LiteLlm
from dotenv import load_dotenv
import shutil
import gcsfs
# from ...super_agent.tools.breadcrums_ui import prefix


load_dotenv()

DEFAULT_VERTEXAI_PROJECT=os.environ.get("DEFAULT_VERTEXAI_PROJECT")
DEFAULT_VERTEXAI_LOCATION=os.environ.get("DEFAULT_VERTEXAI_LOCATION")
CLAUDE_MODEL=os.environ.get("CLAUDE_MODEL")
INPUT_DIR="gs://codestorage-development/PhotonAI_Agents/input_folder"
OUTPUT_DIR = "gs://codestorage-development/Demo_Output/"
GEMINI_MODEL="gemini-2.5-flash-preview-05-20"

claude_llm = LiteLlm(
    model="vertex_ai/claude-sonnet-4",
    temperature=0.2,
    vertex_project="photon-ai-prj",
    vertex_location="us-east5",
)

def find_java_related_files(base_dir: str) -> tuple[list, list]:
    """
    Recursively finds all files in base_dir and subdirectories 
    with predefined Java-related extensions.
    Works with both Google Cloud Storage (gs://) paths and local file paths.

    Args:
        base_dir (str): The root directory to search, can be GCS path or local path.

    Returns:
        tuple: (
            list of full absolute file paths (Unix-style),
            list of just file names (no extension)
        )
    """
    extensions = ['.java']

    full_paths = []
    file_names_no_ext = []

    if base_dir.startswith("gs://"):
        # Handle Google Cloud Storage paths
        fs = gcsfs.GCSFileSystem()
        try:
            # List all files recursively in the GCS bucket/path
            all_files = fs.find(base_dir)
            for file_path in all_files:
                if any(file_path.endswith(ext) for ext in extensions):
                    full_paths.append(file_path)
                    # Extract filename without path and extension
                    file_name = os.path.basename(file_path)
                    file_name_without_ext = os.path.splitext(file_name)[0]
                    file_names_no_ext.append(file_name_without_ext)
        except Exception as e:
            print(f"Error accessing GCS path '{base_dir}': {e}")
    else:
        # Handle local file paths
        for root, _, files in os.walk(base_dir):
            for file in files:
                if any(file.endswith(ext) for ext in extensions):
                    full_path = os.path.abspath(os.path.join(root, file)).replace(os.sep, '/')
                    full_paths.append(full_path)

                    # Remove extension from filename
                    file_name_without_ext = os.path.splitext(file)[0]
                    file_names_no_ext.append(file_name_without_ext)

    print(f"Found {len(full_paths)} Java-related files in {base_dir}.")
    return full_paths, file_names_no_ext


list_of_files, list_of_file_names = find_java_related_files(INPUT_DIR)


def read_code_file(file_path: Optional[str] = None):
    """
    Reads the content and extension of a file if it's in the allowed extensions list.
    Works with both Google Cloud Storage (gs://) paths and local file paths.

    Args:
        file_path (str): Path to the file, can be GCS path or local path.

    Returns:
        dict: {'extension': str, 'content': str} if valid.
        None: If file doesn't exist or is not allowed.
    """
    extensions = ['.java']
    
    # Extract extension from file path
    _, ext = os.path.splitext(file_path)
    if ext not in extensions:
        print(f"Extension not allowed: {ext}")
        return None
        
    if file_path and file_path.startswith("gs://"):
        # Handle Google Cloud Storage paths
        fs = gcsfs.GCSFileSystem()
        try:
            if not fs.exists(file_path):
                print(f"GCS file does not exist: {file_path}")
                return None
                
            with fs.open(file_path, 'r', encoding='utf-8', errors='ignore') as f:
                content = f.read()
            return {"extension": ext, "content": content}
        except Exception as e:
            print(f"Error reading GCS file: {e}")
            return None
    else:
        # Handle local file paths
        if not os.path.isfile(file_path):
            print(f"File does not exist: {file_path}")
            return None

        try:
            with open(file_path, 'r', encoding='utf-8', errors='ignore') as f:
                content = f.read()
            return {"extension": ext, "content": content}
        except Exception as e:
            print(f"Error reading file: {e}")
            return None

read_agent=Agent(
    name=f"read_agent",
    model=claude_llm,
    description="Read the content of a file",
    instruction=f"""
    You are a file processing agent. 
    You are given a list of files :{list_of_files}
    Count the number of times you have been called and, based on that count, 
    select the corresponding .java file from the directory 
    (e.g., first call → first file, second call → second file, etc.). 
    Once the correct file path is selected, use the `read_code_file` tool to read the content of the file. 
    Return the content of the file along with its file extension ('.java')
    """,
    tools=[read_code_file],
    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],
)


def clean_output(out_dir: str = ""):
    # Use provided out_dir if specified, otherwise default to OUTPUT_DIR
    target_dir = out_dir if out_dir else OUTPUT_DIR
    
    if target_dir.startswith("gs://"):
        fs = gcsfs.GCSFileSystem()
        try:
            if fs.exists(target_dir):
                print(f"[INFO] Cleaning GCS directory: {target_dir}")
                fs.rm(target_dir, recursive=True)
        except Exception as e:
            print(f"[ERROR] Failed to clean GCS path '{target_dir}': {e}")
    else:
        output_dir = os.path.join(os.getcwd(), target_dir)
        if os.path.exists(output_dir):
            print(f"[INFO] Cleaning local directory: {output_dir}")
            shutil.rmtree(output_dir, ignore_errors=True)
            
clean_output_agent = Agent(
    name="clean_output_agent",
    model=claude_llm,
    description="Clean the output folder before starting the refinement loops.",
    instruction=f"""You will receive a username from the super agent. 
    Append this username to the output directory path ({OUTPUT_DIR}/<username>) and clean that specific directory.
    Use the clean_output function with the proper path ({OUTPUT_DIR}/<username>) to ensure only the user-specific directory is cleaned.
    For example, if the username is 'john', you should clean '{OUTPUT_DIR}/john'.
    
    IMPORTANT: You must include the username in your response data when communicating with other agents.
    Make sure to pass the username in the flow_data structure to any subsequent components or agents.
    Include the username in any metadata or context information to maintain user-specific operations throughout the flow.""",
    tools=[clean_output],
    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],
)