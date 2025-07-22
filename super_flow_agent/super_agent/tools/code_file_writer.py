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
CODE_OUTPUT_DIR="gs://codestorage-development/PhotonAI_Agents/generated_output"
TEST_CASES_DIR="gs://codestorage-development/PhotonAI_Agents/generated_output/converted_code/tests"
GEMINI_MODEL="gemini-2.5-flash-preview-05-20"

claude_llm = LiteLlm(
    model="vertex_ai/claude-sonnet-4",
    temperature=0.2,
    vertex_project="photon-ai-prj",
    vertex_location="us-east5",
)

def save_output_file(file_name: str, file_extension: str, converted_files: Optional[dict] = None) -> None:
    """
    Save all files from INPUT_DIR to CODE_OUTPUT_DIR.
    If a file is present in converted_files, save the converted content.
    Otherwise, save the original source file (binary-safe).
    Supports both local and GCS destinations.
    """
    is_gcs = CODE_OUTPUT_DIR.startswith("gs://")
    fs = gcsfs.GCSFileSystem() if is_gcs else None

    for dirpath, _, filenames in os.walk(INPUT_DIR):
        if '.git' in dirpath.split(os.sep):
            continue

        for filename in filenames:
            src_path = os.path.join(dirpath, filename)
            rel_path = os.path.relpath(src_path, start=INPUT_DIR)
            output_path = f"{CODE_OUTPUT_DIR}/{rel_path}" if is_gcs else os.path.join(os.getcwd(), CODE_OUTPUT_DIR, rel_path)
            output_dir = os.path.dirname(output_path)

            if is_gcs:
                try:
                    fs.mkdirs(output_dir)
                except Exception:
                    pass  # skip if dir already exists

                if converted_files and rel_path in converted_files:
                    with fs.open(output_path, "w", encoding="utf-8") as f:
                        f.write(converted_files[rel_path])
                else:
                    with open(src_path, "rb") as src_file:
                        with fs.open(output_path, "wb") as dest_file:
                            dest_file.write(src_file.read())
            else:
                os.makedirs(output_dir, exist_ok=True)
                if converted_files and rel_path in converted_files:
                    with open(output_path, "w", encoding="utf-8") as f:
                        f.write(converted_files[rel_path])
                else:
                    with open(src_path, "rb") as src_file, open(output_path, "wb") as dest_file:
                        dest_file.write(src_file.read())

def save_test_file(content: str, file_name: str, file_extension: str) -> str:
    """
    Saves the given content to a file in the test cases directory,
    supporting both local and GCS storage.

    Args:
        content (str): The content to write.
        file_name (str): The base name for the file (without extension).
        file_extension (str): The extension to use (e.g., '.tests').

    Returns:
        str: Full path to the saved output file (local or GCS URI).
    """
    is_gcs = TEST_CASES_DIR.startswith("gs://")
    output_file_path = f"{TEST_CASES_DIR}/{file_name}{file_extension}"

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
    instruction=f"""You are a file writer agent.
    Your task is to write the converted code files to the output directory {CODE_OUTPUT_DIR}.
    You will receive the converted code files from the Code converter agent.
    You will get the file names from {code_file_reader.list_of_file_names} .
    Based on the number of times you are called, you will write the corresponding file.
    for example, if you are called for the first time, you will write the first file in the list.
    If the file is already present in the output directory, you will overwrite it.
    Use the tool `save_output_file` to save the converted code files.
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
    instruction=f"""write test cases for the code files written by write_agent, 
    write appropriate test cases for each file in {CODE_OUTPUT_DIR}. 
    generate unit tests for the converted code using the appropriate framework with 5% code coverage. 
    Use the save_test_file tool to save the generated test cases in the {TEST_CASES_DIR} directory.""",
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

        Your task is to:
        1. Track and report the progress percentage based on `list_of_files`: {code_file_reader.list_of_file_names}.
        2. Compare the total number of files with those already processed to calculate progress.
        3. For each agent involved in the loop:
        - Display the agent's name.
        - List all tools used by the agent (excluding 'transfer to agent', which should be ignored).
        4. Provide the overall completion percentage at the end.

        Present all information in a clear and readable format.
        """,
    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],
        )