import os
import shutil
import stat
import subprocess
from typing import Optional
from git import Repo
from google.adk.agents import Agent
# from google.adk.models.lite_llm import LiteLlm
from dotenv import load_dotenv
from . import breadcrums_ui
from google.adk.models.lite_llm import LiteLlm
# from .breadcrums_ui import prefix

load_dotenv()

# Hardcoded token and GitHub URL
# GITHUB_USERNAME = os.environ.get("GITHUB_USERNAME")
# GITHUB_TOKEN = os.environ.get("GITHUB_TOKEN")
BITBUCKET_URL ="https://bitbucket.org/photon_ai/interchnge_msg_java_repo/src/main/"
DOWNLOAD_DIR = "gs://codestorage-development/PhotonAI_Agents/input_folder"

DEFAULT_VERTEXAI_PROJECT=os.environ.get("DEFAULT_VERTEXAI_PROJECT")
DEFAULT_VERTEXAI_LOCATION=os.environ.get("DEFAULT_VERTEXAI_LOCATION")
GEMINI_MODEL=os.environ.get("GEMINI_MODEL")
claude_llm = LiteLlm(
    model="vertex_ai/claude-sonnet-4",
    temperature=0.2,
    vertex_project="photon-ai-prj",
    vertex_location="us-east5",
)
# def force_delete(func, path, exc_info):
#     """Force remove read-only files or fix access errors."""
#     os.chmod(path, stat.S_IWRITE)
#     func(path)

def download_bitbucket_repo(url: Optional[str] = None):
    # Clean the DOWNLOAD_DIR before downloading the new repo
    if os.path.exists(DOWNLOAD_DIR):
        shutil.rmtree(DOWNLOAD_DIR)
    os.makedirs(DOWNLOAD_DIR, exist_ok=True)  # Ensure the directory exists

    try:
        Repo.clone_from(url, DOWNLOAD_DIR, multi_options=["--recursive"])
    except Exception as e:
        raise Exception(f"Failed to clone repo: {str(e)}")


bitbucket_agent=Agent(
    name=f"bitbucket_agent",
    model=claude_llm,
    description="Download a Bitbucket repository",
    instruction=f"You are a repository download agent. You are given a Bitbucket repository URL: {BITBUCKET_URL}. Clone the repository into the specified directory: {DOWNLOAD_DIR}.",
    tools=[download_bitbucket_repo],
    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],
)

