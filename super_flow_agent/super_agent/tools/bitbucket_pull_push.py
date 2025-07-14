import os
from google.adk.agents import Agent
from dotenv import load_dotenv
# from . import bitbucket_download
import subprocess
from typing import Optional
from google.adk.models.lite_llm import LiteLlm
from git import Repo
import shutil
from . import breadcrums_ui
# from ...super_agent.tools.breadcrums_ui import prefix

load_dotenv()

CODE_OUTPUT_DIR="gs://codestorage-development/PhotonAI_Agents/generated_output/converted_code"

BITBUCKET_PUSH_URL = "https://bitbucket.org/photon_ai/converted_code_20jun.git"

DEFAULT_VERTEXAI_PROJECT=os.environ.get("DEFAULT_VERTEXAI_PROJECT")
DEFAULT_VERTEXAI_LOCATION=os.environ.get("DEFAULT_VERTEXAI_LOCATION")
GEMINI_MODEL="gemini-2.5-flash-preview-05-20"  # Default model, can be overridden

BITBUCKET_USERNAME = "sibiparanthagan"
BITBUCKET_APP_PASSWORD = "ATBBpTByBeCc5YjJLvUKhAvMa8EtE1B5EEF6"

claude_llm = LiteLlm(
    model="vertex_ai/claude-sonnet-4",
    temperature=0.2,
    vertex_project="photon-ai-prj",
    vertex_location="us-east5",
)

def pull_bitbucket_repo(url: Optional[str] = None, branch: Optional[str] = None):
    # Clean the CODE_OUTPUT_DIR before downloading the new repo
    if os.path.exists(CODE_OUTPUT_DIR):
        shutil.rmtree(CODE_OUTPUT_DIR)
    os.makedirs(CODE_OUTPUT_DIR, exist_ok=True)  # Ensure the directory exists

    try:
        clone_args = {"multi_options": ["--recursive"]}
        if branch:
            clone_args["branch"] = branch
        repo = Repo.clone_from(url, CODE_OUTPUT_DIR, **clone_args)
        active_branch = repo.active_branch.name
        print(f"[SUCCESS] Repository cloned to {CODE_OUTPUT_DIR} on branch '{active_branch}'")
        return active_branch
    except Exception as e:
        print(f"[ERROR] Failed to clone repo: {str(e)}")
        raise

def push_to_bitbucket(branch: Optional[str] = None):
    try:
        if not os.path.isdir(CODE_OUTPUT_DIR):
            print(f"[ERROR] CODE_OUTPUT_DIR does not exist: {CODE_OUTPUT_DIR}")
            return

        # Authenticate by embedding username and app password into the URL
        auth_repo_url = BITBUCKET_PUSH_URL.replace(
            "https://",
            f"https://{BITBUCKET_USERNAME}:{BITBUCKET_APP_PASSWORD}@"
        )

        os.chdir(CODE_OUTPUT_DIR)

        # Set remote URL to include authentication
        subprocess.run(["git", "remote", "set-url", "origin", auth_repo_url], check=True)

        # Stage all changes
        subprocess.run(["git", "add", "."], check=True)

        # Try to commit (skip if no changes)
        commit_result = subprocess.run(
            ["git", "commit", "-m", "Automated push from script"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True
        )
        if commit_result.returncode != 0:
            if (
                "nothing to commit" in commit_result.stderr.lower()
                or "up to date" in commit_result.stdout.lower()
                or "up to date" in commit_result.stderr.lower()
            ):
                print("[INFO] No changes to commit.")
            else:
                print(f"[ERROR] Commit failed: {commit_result.stderr.strip()} {commit_result.stdout.strip()}")
            return

        # Get current branch name, or use provided branch
        if branch is None:
            result = subprocess.run(
                ["git", "rev-parse", "--abbrev-ref", "HEAD"],
                capture_output=True,
                text=True,
                check=True
            )
            branch = result.stdout.strip()

        # Force push to the branch
        subprocess.run(["git", "push", "-u", "--force", "origin", branch], check=True)

        print(f"[SUCCESS] Changes force-pushed to Bitbucket repository: {BITBUCKET_PUSH_URL} on branch '{branch}'")

    except subprocess.CalledProcessError as e:
        print(f"[ERROR] Git command failed: {e}")
    except Exception as e:
        print(f"[ERROR] Unexpected error: {e}")

bitbucket_pull_agent = Agent(

    name=f"bitbucket_pull_agent",

    model=claude_llm,

    description="Bitbucket Pulling Agent",

    instruction=f"You are a github pulling agent. You will use pull_bitbucket_repo tool to pull all the files from repository and store it in predefinced directory {CODE_OUTPUT_DIR}",

    tools=[pull_bitbucket_repo],

    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],

)

bitbucket_push_agent = Agent(

    name=f"bitbucket_push_agent",

    model=claude_llm,

    description="File  Displaying agent",

    instruction=f"You are a github pushing agent that can masterfully use the push_to_bitbucket tool to push the files in {CODE_OUTPUT_DIR} to the github repository",

    tools=[push_to_bitbucket],

    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],

)