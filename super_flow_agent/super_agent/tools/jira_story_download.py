import os
import requests
from dotenv import load_dotenv
from google.adk.agents import Agent
from google.adk.models.lite_llm import LiteLlm
# from .breadcrums_ui import prefix
from typing import Union
import re
from . import breadcrums_ui
import shutil
import gcsfs
# from super_agent.sub_agents.qe_generator import qe_generator_agent

# Load environment variables
load_dotenv()

# Get credentials from environment
JIRA_EMAIL ="sibi.paranthagan@photon.com"
JIRA_API_TOKEN ="ATATT3xFfGF0H-YawRBk_vLSQuSKLkovbf1RovFzJ1xYsepEG1e-ijLhEDaQUiLruCGXCY7WG4ZHMVNLB9mdN7vI7Fmr6AUxLh0_7spQI3T6hdZH_ile9AywyOwsaxIvWfnznuTook0YaZNBlTYEeZXKNPuszvBzmHBJCLjtsLn-vPhgFgKucMI=D81969E1"
OUTPUT_DIR = "gs://codestorage-development/Demo_Output"
# OUTPUT_DIR="super_flow_agent/generated_output"
GEMINI_MODEL = "gemini-2.5-flash-preview-05-20"

claude_llm = LiteLlm(
    model="vertex_ai/claude-sonnet-4",
    temperature=0.2,
    vertex_project="photon-ai-prj",
    vertex_location="us-east5",
)

def fetch_single_user_story(jira_url: str) -> dict:
    """
    Fetch a single Jira user story given its full issue URL.
    Example: https://photon.atlassian.net/browse/P13456-43
    """
    # Extract base URL and issue key
    match = re.match(r"(https://[^/]+)/browse/([A-Z0-9\-]+)", jira_url)
    if not match:
        raise ValueError("Invalid Jira issue URL format.")
    base_url, jira_id = match.groups()

    url = f"{base_url}/rest/api/2/issue/{jira_id}"
    response = requests.get(
        url,
        auth=(JIRA_EMAIL, JIRA_API_TOKEN),
        headers={"Accept": "application/json"}
    )
    response.raise_for_status()
    data = response.json()
    fields = data.get("fields", {})
    return {
        "key": jira_id,
        "summary": fields.get("summary"),
        "description": fields.get("description")
    }

def fetch_multiple_user_stories(jira_url, jql_query, start_at=0, max_results=50):
    url = f"{jira_url}/rest/api/2/search"
    params = {
        "jql": jql_query,
        "startAt": start_at,
        "maxResults": max_results,
        "fields": "summary"
    }
    response = requests.get(
        url,
        auth=(JIRA_EMAIL, JIRA_API_TOKEN),
        headers={"Accept": "application/json"},
        params=params
    )
    response.raise_for_status()
    issues = response.json().get("issues", [])
    return [
        {"key": issue["key"], "summary": issue["fields"].get("summary")}
        for issue in issues
    ]

def fetch_jira_stories_v2(jira_url: str, mode: str, id_or_query: str = "", start_at: int = 0, max_results: int = 50) -> Union[dict, list]:
    """
    mode: 'single' or 'multiple'
    id_or_query: if mode == 'single' => jira_id
                 if mode == 'multiple' => jql_query
    If jira_url is a direct issue URL (e.g., https://photon.atlassian.net/browse/P13456-43),
    extract the base URL and the key automatically.
    """

    load_dotenv()
    # If the user provides a direct issue URL, extract base and key
    match = re.match(r"(https://[^/]+)/browse/([A-Z0-9\-]+)", jira_url)
    if match:
        base_url, jira_key = match.groups()
        jira_url = base_url
        mode = "single"
        id_or_query = jira_key

    if mode == "single":
        url = f"{jira_url}/rest/api/2/issue/{id_or_query}"
        res = requests.get(url, auth=(JIRA_EMAIL, JIRA_API_TOKEN), headers={"Accept": "application/json"})
        res.raise_for_status()
        fields = res.json().get("fields", {})
        return {
            "key": id_or_query,
            "summary": fields.get("summary"),
            "description": fields.get("description")
        }
    elif mode == "multiple":
        url = f"{jira_url}/rest/api/2/search"
        res = requests.get(
            url,
            auth=(JIRA_EMAIL, JIRA_API_TOKEN),
            headers={"Accept": "application/json"},
            params={
                "jql": id_or_query,
                "startAt": start_at,
                "maxResults": max_results,
                "fields": "summary"
            }
        )
        res.raise_for_status()
        issues = res.json().get("issues", [])
        return [
            {"key": issue["key"], "summary": issue["fields"]["summary"]}
            for issue in issues
        ]
    else:
        raise ValueError("Mode must be 'single' or 'multiple'")
    

jira_agent = Agent(
    name=f"jira_agent",
    model=claude_llm,
    description="Jira Pulling Agent",
    instruction=f"You are a Jira pulling agent. You will use fetch_single_user_story to fetch user story and description from Jira. The user will provide the Jira URL.",
    tools=[fetch_single_user_story],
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