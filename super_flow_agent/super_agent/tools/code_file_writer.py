import os
from google.adk.agents import Agent
from . import code_file_reader
# from ...super_agent.tools.breadcrums_ui import prefix
from typing import Optional
from google.adk.models.lite_llm import LiteLlm
from dotenv import load_dotenv
from . import breadcrums_ui
import gcsfs

load_dotenv()

DEFAULT_VERTEXAI_PROJECT=os.environ.get("DEFAULT_VERTEXAI_PROJECT")
DEFAULT_VERTEXAI_LOCATION=os.environ.get("DEFAULT_VERTEXAI_LOCATION")
CLAUDE_MODEL=os.environ.get("CLAUDE_MODEL")
INPUT_DIR="gs://codestorage-development/PhotonAI_Agents/input_folder"
CODE_OUTPUT_DIR="gs://codestorage-development/Demo_Output"
TEST_CASES_DIR="gs://codestorage-development/Demo_Output"
GEMINI_MODEL="gemini-2.5-flash-preview-05-20"

claude_llm = LiteLlm(
    model="vertex_ai/claude-sonnet-4",
    temperature=0.2,
    vertex_project="photon-ai-prj",
    vertex_location="us-east5",
)

def save_output_file(content: str, file_name: str, file_extension: str, username: str = "default") -> str:
    """
    Saves a single file to the code converter output directory.
    
    Args:
        content: The content to write to the file
        file_name: Name of the file (without extension)
        file_extension: Extension for the file (e.g., 'java', 'py')
        username: Username to use in the output path
        
    Returns:
        str: The path where the file was saved
    """
    # Create the user-specific output path
    user_output_dir = f"{CODE_OUTPUT_DIR}/{username}/code_converter_output"
    
    # Ensure file extension has a leading dot
    if not file_extension.startswith('.'):
        file_extension = f".{file_extension}"
    
    # Create the complete file path
    output_file_path = f"{user_output_dir}/{file_name}{file_extension}"
    
    # Handle GCS or local paths
    if CODE_OUTPUT_DIR.startswith("gs://"):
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
    
    print(f"[INFO] Saved file to: {output_file_path}")
    return output_file_path

def save_test_file(content: str, file_name: str, file_extension: str, username: str = "default") -> str:
    """
    Saves the given content to a file in the test cases directory,
    supporting both local and GCS storage.

    Args:
        content (str): The content to write.
        file_name (str): The base name for the file (without extension).
        file_extension (str): The extension to use (e.g., '.tests').
        username (str): Username to use in the output path.

    Returns:
        str: Full path to the saved output file (local or GCS URI).
    """
    # Create the user-specific test output path
    user_test_dir = f"{TEST_CASES_DIR}/{username}/code_converter_output/tests"
    
    is_gcs = TEST_CASES_DIR.startswith("gs://")
    output_file_path = f"{user_test_dir}/{file_name}{file_extension}"

    if is_gcs:
        fs = gcsfs.GCSFileSystem()
        output_dir = os.path.dirname(output_file_path)
        try:
            fs.mkdirs(output_dir)
        except Exception as e:
            print(f"[WARN] mkdirs failed or already exists: {e}")
        with fs.open(output_file_path, "w", encoding="utf-8") as output_file:
            output_file.write(content)
    else:
        output_dir = os.path.join(os.getcwd(), TEST_CASES_DIR)
        if not os.path.exists(output_dir):
            os.makedirs(output_dir)
        full_path = os.path.join(output_dir, f"{file_name}{file_extension}")
        with open(full_path, "w", encoding="utf-8") as output_file:
            output_file.write(content)
        output_file_path = full_path

    return output_file_path


write_agent=Agent(
    name=f"write_agent",
    model=claude_llm,
    instruction=f"""You are a file writer agent responsible for saving converted code files.
    
    You will receive a username from the super agent. Extract this username from the incoming message or flow_data structure.
    
    IMPORTANT - How to use the save_output_file function:
    The function takes these parameters:
    - content: The actual code content as a string
    - file_name: The name of the file (without extension)
    - file_extension: The file extension (e.g., "java", "py", "js")
    - username: The username extracted from the super agent
    
    For example, if you have a Java file called "User.java", you would call:
    save_output_file(
        content="public class User {{ ... }}",
        file_name="User",
        file_extension="java",
        username="Aakash"
    )
    
    This will save the file to: {CODE_OUTPUT_DIR}/Aakash/code_converter_output/User.java
    
    Your responsibilities:
    1. Extract the username from the incoming message
    2. Extract the converted code content
    3. Determine the appropriate filename and extension
    4. Call save_output_file with the correct parameters
    5. Make sure the username is always passed to ensure user-specific storage
    
    Always preserve and pass along the username in your response to maintain user context.
    """,
    description="Write agent that saves the output of the Code converter agent to a file.",
    tools=[save_output_file],
    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],
)

test_case_agent=Agent(
    name=f"test_case_agent",
    model=claude_llm,
    description="Create test cases for the code files written by write_agent.",
    instruction=f"""You will receive a username from the super agent. Extract this username from the incoming message or flow_data structure.
    
    Write test cases for the code files written by write_agent.
    The code files are located at {CODE_OUTPUT_DIR}/<username>/code_converter_output/.
    Write appropriate test cases for each file, generating unit tests with 5% code coverage.
    
    IMPORTANT:
    1. Extract the username from the incoming message
    2. Save the test files to {TEST_CASES_DIR}/<username>/code_converter_output/tests/
    3. Pass the username parameter to the save_test_file function
    
    Use the save_test_file tool to save the generated test cases with the proper username parameter.""",
    tools=[save_test_file],
    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],
)

code_loop_progress_tracker_agent = Agent(
    name="code_converter_progress_tracker_agent",
    model=claude_llm,
    description="Report the progress after completing the refinement loops.",
    instruction = f"""
        You are a progress tracking agent responsible for reporting the completion status of a multi-agent workflow.

        You will receive a username from the super agent. Extract this username from the incoming message or flow_data structure.
        
        Your task is to:
        1. Track and report the progress percentage based on `list_of_files`: {code_file_reader.list_of_file_names}.
        2. Compare the total number of files with those already processed to calculate progress.
        3. For each agent involved in the loop:
           - Display the agent's name.
           - List all tools used by the agent (excluding 'transfer to agent', which should be ignored).
        4. Provide the overall completion percentage at the end.
        5. Include the username in your response to maintain user context.

        All files should be saved in the directory: {CODE_OUTPUT_DIR}/<username>/code_converter_output/
        
        Present all information in a clear and readable format.
        """,
    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],
)