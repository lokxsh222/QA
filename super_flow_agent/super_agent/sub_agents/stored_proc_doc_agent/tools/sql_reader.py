"""SQL file reader agent for stored procedure documentation."""
import os
from typing import Optional
from google.adk.agents import Agent
from google.adk.models.lite_llm import LiteLlm
from dotenv import load_dotenv
from .paths import INPUT_DIR, SQL_EXTENSIONS
from .sql_parser import find_sql_files, read_sql_file, parse_sql_procedures, analyze_sql_logic
from ....super_agent.tools import breadcrums_ui

load_dotenv()

claude_llm = LiteLlm(
    model="vertex_ai/claude-sonnet-4",
    temperature=0.2,
    vertex_project="photon-ai-prj",
    vertex_location="us-east5",
)

# Find SQL files on initialization
list_of_sql_files, list_of_sql_file_names = find_sql_files(INPUT_DIR)


def read_and_parse_sql_file(file_path: Optional[str] = None, file_index: Optional[int] = None) -> dict:
    """
    Reads and parses a SQL file to extract stored procedures.
    
    Args:
        file_path (Optional[str]): Path to the SQL file (if None, uses file_index)
        file_index (Optional[int]): Index into list_of_sql_files (if file_path is None)
        
    Returns:
        dict: Parsed SQL objects with metadata
    """
    # Determine file path
    if file_path:
        sql_file_path = file_path
    elif file_index is not None and 0 <= file_index < len(list_of_sql_files):
        sql_file_path = list_of_sql_files[file_index]
    else:
        # Default to first file if available
        if list_of_sql_files:
            sql_file_path = list_of_sql_files[0]
        else:
            return {"error": "No SQL files found", "objects": []}
    
    # Read the file
    file_data = read_sql_file(sql_file_path)
    if not file_data:
        return {"error": f"Could not read file: {sql_file_path}", "objects": []}
    
    # Parse SQL objects
    sql_content = file_data.get('content', '')
    filename = file_data.get('filename', 'unknown')
    
    objects = parse_sql_procedures(sql_content, filename)
    
    # Analyze each object
    for obj in objects:
        analysis = analyze_sql_logic(obj.get('body', ''))
        obj['analysis'] = analysis
    
    return {
        "file_path": sql_file_path,
        "filename": filename,
        "objects": objects,
        "object_count": len(objects)
    }


# SQL Reader Agent
sql_reader_agent = Agent(
    name="stored_proc_sql_reader_agent",
    model=claude_llm,
    description="Read and parse SQL files to extract stored procedures, functions, and views.",
    instruction=f"""
    You are a SQL file processing agent.
    
    You are given a list of SQL files: {list_of_sql_files[:10]}... (showing first 10)
    
    Your task is to:
    1. Read SQL files from the input directory
    2. Parse SQL syntax to identify stored procedures, functions, and views
    3. Extract metadata (parameters, return types, logic)
    4. Analyze the SQL logic (queries, control flow, dependencies)
    
    Use the read_and_parse_sql_file tool with:
    - file_index: The index of the file in the list (0-based)
    OR
    - file_path: The full path to a specific SQL file
    
    The tool will return:
    - file_path: Path to the processed file
    - filename: Name of the file
    - objects: List of parsed SQL objects (procedures, functions, views)
    - object_count: Number of objects found
    
    Each object contains:
    - type: 'procedure', 'function', or 'view'
    - name: Object name
    - parameters: List of parameters with types and directions
    - return_type: Return type (for functions)
    - body: SQL body/implementation
    - analysis: Logic analysis (tables used, queries, control flow, etc.)
    
    Process files systematically and provide the parsed results to the next agent.
    """,
    tools=[read_and_parse_sql_file],
    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],
)


# Clean output agent for stored proc doc
def clean_stored_proc_output(out_dir: str = "", username: str = "default"):
    """Clean the output directory for stored procedure documentation."""
    from .paths import OUTPUT_DIR
    import shutil
    import gcsfs
    
    # Create user-specific output path
    if out_dir:
        target_dir = f"{out_dir}/{username}/stored_proc_doc_output"
    else:
        target_dir = f"{OUTPUT_DIR}/{username}/stored_proc_doc_output"
    
    if target_dir.startswith("gs://"):
        fs = gcsfs.GCSFileSystem()
        try:
            if fs.exists(target_dir):
                print(f"[INFO] Cleaning GCS directory: {target_dir}")
                fs.rm(target_dir, recursive=True)
        except Exception as e:
            print(f"[ERROR] Failed to clean GCS path '{target_dir}': {e}")
    else:
        if os.path.exists(target_dir):
            print(f"[INFO] Cleaning local directory: {target_dir}")
            shutil.rmtree(target_dir, ignore_errors=True)


clean_output_agent = Agent(
    name="stored_proc_doc_clean_output_agent",
    model=claude_llm,
    description="Clean the output folder before starting stored procedure documentation generation.",
    instruction=f"""
    You will receive a username from the super agent. 
    Clean the user-specific output directory for stored procedure documentation.
    Use the clean_stored_proc_output function with the username to ensure only the user-specific directory is cleaned.
    
    IMPORTANT: You must include the username in your response data when communicating with other agents.
    Make sure to pass the username in the flow_data structure to any subsequent components or agents.
    """,
    tools=[clean_stored_proc_output],
    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],
)

