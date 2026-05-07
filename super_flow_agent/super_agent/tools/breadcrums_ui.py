from google.adk.agents.callback_context import CallbackContext
from google.adk.agents import Agent
from google.genai.types import Content
import json
from google.genai import types
from datetime import datetime
import re
import os

def read_agent_tree():
    """
    Reads the agent tree from a JSON file and returns:
    - data: list of dictionaries (agent tree)
    - prefix: the common prefix in all agent names (before the first underscore)
    """
    base_dir = os.path.dirname(os.path.abspath(__file__))
    file_path = os.path.join(base_dir, "..", "..", "agent_tree.json")
    file_path = os.path.abspath(file_path)
    with open(file_path, "r") as f:
        data = json.load(f)
        data = json.loads(data)
    # Find the prefix (before the first underscore) from the first agent name
    first_agent = data[0]["parent"]
    prefix = first_agent.split("_")[0] if "_" in first_agent else ""
    return data, prefix

data, prefix = read_agent_tree()

# Lookup map
parent_lookup = {entry["child"]: entry["parent"] for entry in data}

# Convert underscore name to space-separated name
def to_title_case(s):
    return s.replace("_", " ").title()

# Ancestry resolver
def get_agent_flow(agent_name):
    if agent_name not in parent_lookup.values() and agent_name not in parent_lookup:
        return []  # Not found

    # Case 1: Top-level root agent
    if agent_name not in parent_lookup:
        return [{"parent": to_title_case(agent_name)}]

    # Case 2: Mid-level or leaf node
    path = []
    current = agent_name
    while current in parent_lookup:
        parent = parent_lookup[current]
        path.insert(0, {
            "parent": to_title_case(parent),
            "child": to_title_case(current)
        })
        current = parent

    return path

def flow_bread_crums(*, callback_context: CallbackContext) -> None:
    """
    Logs a dynamic message using context data.
    Example output:
    Breadcrums is working | agent='my_agent', step='step_name', invocation='XYZ'
    """
    agent_name = callback_context.agent_name
    invocation_id = callback_context.invocation_id
    step = getattr(callback_context, "step_name", "unknown")  # step_name if available

    print(
        f"Breadcrums is working | agent='{agent_name}', "
        f"step='{step}', invocation='{invocation_id}'"
    )
    print(f"Agent flow is : {get_agent_flow(agent_name)}")
    # Returning None allows normal agent execution to proceed
    return None

tools_map = {
    "qe_generator_agent": [],
    "code_converter_agent": [],
    "github_Agent": ["fetch_github_repositories"],
    "test_case_agent": ["save_test_file"],
    "write_agent": ["save_output_file"],
    "read_agent": ["read_code_file"],
    "qe_write_agent": ["save_output_file"],
    "qe_read_agent": ["source_file_reader"],
    "jira_agent": ["fetch_single_user_story"],
}

def agent_start_record(*, callback_context: CallbackContext) -> None:
    global start_time 
    start_time = datetime.now()
    print(f"Agent start time: {(start_time)}")
    return None

def agent_tracker(*, callback_context: CallbackContext) -> None:
    """
    Logs a dynamic message using context data.
    Example output:
    Agent tracker is working | agent='my_agent', step='step_name', invocation='XYZ'
    """
    agent_name = callback_context.agent_name
    invocation_id = callback_context.invocation_id  
    end_time = datetime.now()
    print(f"Agent end time: {(end_time)}")
    time_run = (end_time-start_time).total_seconds()
    tools_used = [""]
    llm_response = getattr(callback_context, "llm_response", None)
    llm_text = ""
    llm_response = getattr(callback_context, "llm_response", None)
    print("llm_response:", llm_response)
    if llm_response:
        print("llm_response.content:", getattr(llm_response, "content", None))
        if hasattr(llm_response, "content") and hasattr(llm_response.content, "parts"):
            print("llm_response.content.parts:", llm_response.content.parts)
            if llm_response.content.parts:
                print("llm_response.content.parts[0]:", llm_response.content.parts[0])
                print("llm_response.content.parts[0].text:", getattr(llm_response.content.parts[0], "text", None))
            else:
                print("llm_response.content.parts is empty")
        else:
            print("llm_response.content has no 'parts' attribute")
    else:
        print("No llm_response in callback_context")

    mess = (
        f"{agent_name} is done and invocation {invocation_id} at time {time_run}. "
        f"{llm_text}"
    )
    if f"{agent_name}" in tools_map:
        tools_used = tools_map[f"{agent_name}"]
    else:
        print(f"No tools found for agent: {agent_name}")
    response = {
        "AGENT_TRACKER_RESPONSE": {
            "agent": agent_name,
            "invocation": invocation_id,
            "time": time_run,
            "tools": tools_used,
            "response_to_user": mess
        },
        "refined_response":{"message":mess}
    }
    content = types.Content(
        role="model",
        parts=[types.Part(text=json.dumps(response))]
    )
    return content




 
 