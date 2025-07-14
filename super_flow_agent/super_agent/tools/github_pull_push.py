# Use tempfile for unique temp dirs
import os
import shutil
import tempfile
from typing import Optional
from git import Repo, GitCommandError
from dotenv import load_dotenv
from google.adk.agents import Agent
from google.adk.models.lite_llm import LiteLlm
import gcsfs
import subprocess
# Load .env file
load_dotenv()

# Environment variables
GITHUB_USERNAME ="Aakash-Thanigaivel"
GITHUB_TOKEN ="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"
GITHUB_REPO_URL ="https://github.com/Aakash-Thanigaivel/Casual_Git/tree/1107_july" # saving the output here
GITHUB_input_URL ="https://github.com/Aakash-Thanigaivel/Pulling_Repo/tree/03july" # taking the input repo from here
DOWNLOAD_DIR = "gs://codestorage-development/PhotonAI_Agents/input_folder"
GEMINI_MODEL = "gemini-2.5-flash-preview-05-20"
CODE_OUTPUT_DIR = "gs://codestorage-development/PhotonAI_Agents/generated_output/converted_code"
# Default fallback URL
DEFAULT_GITHUB_URL = GITHUB_REPO_URL
DEFAULT_VERTEXAI_PROJECT=os.environ.get("DEFAULT_VERTEXAI_PROJECT")
DEFAULT_VERTEXAI_LOCATION=os.environ.get("DEFAULT_VERTEXAI_LOCATION")

# Format the GitHub URL with credentials for authentication
BASE_GITHUB_URL = "https://github.com/Aakash-Thanigaivel/Pulling_Repo"
AUTH_GITHUB_URL = f"https://{GITHUB_USERNAME}:{GITHUB_TOKEN}@github.com/Aakash-Thanigaivel/Pulling_Repo"
GITHUB_input_URL = f"{BASE_GITHUB_URL}/tree/03july"
DOWNLOAD_DIR = "gs://codestorage-development/PhotonAI_Agents/input_folder"

CLAUDE_MODEL=os.environ.get("CLAUDE_MODEL")
claude_llm = LiteLlm(
    model="vertex_ai/claude-sonnet-4",
    temperature=0.2,
    vertex_project="photon-ai-prj",
    vertex_location="us-east5",
)


# --- Utility to extract repo URL and branch from /tree/ URLs ---
import re

def parse_github_url(url: str):
    """
    Extracts the base repo URL and branch name from a GitHub URL.
    Returns (repo_url, branch) tuple. Branch is None if not present.
    """
    # Remove any trailing slash
    url = url.rstrip('/')
    m = re.match(r'(https://github.com/[^/]+/[^/]+)(/tree/([^/]+))?', url)
    if m:
        repo_url = m.group(1) + '.git'
        branch = m.group(3) if m.group(3) else None
        return repo_url, branch
    return url, None

# Injects token for private repo access
def inject_token_into_github_url(url: str) -> str:
    if GITHUB_USERNAME and GITHUB_TOKEN:
        return url.replace("https://", f"https://{GITHUB_USERNAME}:{GITHUB_TOKEN}@")
    return url


# Clones a GitHub repo into a fresh local folder
def download_github_repo(repo_url: str = GITHUB_input_URL, download_dir: str = DOWNLOAD_DIR):
    """
    Downloads a GitHub repository to the specified directory.
    
    Args:
        repo_url: URL of the GitHub repository to download
        download_dir: Directory to save the repository contents
            - Can be a local directory path or a GCS path (gs://)
    
    Returns:
        str: Message indicating success or failure
    """
    try:
        print(f"Attempting to download from {repo_url} to {download_dir}")
        
        # Prepare authenticated URL
        auth_url = repo_url
        if repo_url.startswith(BASE_GITHUB_URL):
            auth_url = auth_url.replace(BASE_GITHUB_URL, AUTH_GITHUB_URL)
        
        # Check if the download directory is a GCS path
        if download_dir.startswith("gs://"):
            # Create a temporary directory for cloning
            with tempfile.TemporaryDirectory() as temp_dir:
                print(f"Created temporary directory: {temp_dir}")
                
                # Extract repo name from URL to use as folder name
                repo_name = repo_url.split("/")[-1]
                if repo_name == "":
                    repo_name = repo_url.split("/")[-2]
                
                # Clone the repository to the temporary directory
                repo_path = os.path.join(temp_dir, repo_name)
                # Normalize path to use forward slashes for Git
                repo_path = repo_path.replace('\\', '/')
                try:
                    # Handle different GitHub URL formats
                    if "/tree/" in repo_url:
                        # URL is to a specific branch
                        auth_base_url = auth_url.split("/tree/")[0]
                        branch = repo_url.split("/tree/")[1]
                        git_env = os.environ.copy()
                        Repo.clone_from(auth_base_url, repo_path, branch=branch, env=git_env)
                    else:
                        # URL is to the repository root
                        git_env = os.environ.copy()
                        Repo.clone_from(auth_url, repo_path, env=git_env)
                    
                    print(f"Successfully cloned repo to {repo_path}")
                    
                    # Upload the repository contents to GCS
                    gcs_fs = gcsfs.GCSFileSystem()
                    bucket_path = download_dir.replace("gs://", "")
                    
                    for root, dirs, files in os.walk(repo_path):
                        for file in files:
                            local_file_path = os.path.join(root, file)
                            # Normalize path to use forward slashes
                            local_file_path = local_file_path.replace('\\', '/')
                            # Calculate the relative path within the repo
                            rel_path = os.path.relpath(local_file_path, repo_path)
                            # Ensure forward slashes for GCS paths
                            rel_path = rel_path.replace('\\', '/')
                            # Construct the GCS destination path
                            gcs_file_path = f"{bucket_path}/{rel_path}"
                            
                            # Create directories if needed
                            gcs_dir_path = f"/gcs/{bucket_path}/{os.path.dirname(rel_path)}"
                            gcs_dir_path = gcs_dir_path.replace('\\', '/')
                            os.makedirs(gcs_dir_path, exist_ok=True)
                            
                            # Upload the file
                            gcs_fs.put(local_file_path, gcs_file_path)
                    
                    return f"Successfully downloaded repository to GCS path: {download_dir}"
                
                except GitCommandError as e:
                    return f"Git error: {str(e)}"
                except Exception as e:
                    return f"Error uploading to GCS: {str(e)}"
        else:
            # Local directory path
            # Create the directory if it doesn't exist
            os.makedirs(download_dir, exist_ok=True)
            
            # Extract repo name from URL to use as folder name
            repo_name = repo_url.split("/")[-1]
            if repo_name == "":
                repo_name = repo_url.split("/")[-2]
            
            repo_path = os.path.join(download_dir, repo_name)
            # Normalize path to use forward slashes for Git
            repo_path = repo_path.replace('\\', '/')
            
            # Remove existing directory if it exists
            if os.path.exists(repo_path):
                shutil.rmtree(repo_path)
            
            try:
                # Handle different GitHub URL formats
                if "/tree/" in repo_url:
                    # URL is to a specific branch
                    auth_base_url = auth_url.split("/tree/")[0]
                    branch = repo_url.split("/tree/")[1]
                    git_env = os.environ.copy()
                    Repo.clone_from(auth_base_url, repo_path, branch=branch, env=git_env)
                else:
                    # URL is to the repository root
                    git_env = os.environ.copy()
                    Repo.clone_from(auth_url, repo_path, env=git_env)
                
                return f"Successfully downloaded repository to local path: {repo_path}"
            
            except GitCommandError as e:
                return f"Git error: {str(e)}"
    
    except Exception as e:
        return f"Error downloading repository: {str(e)}"

# Pulls latest changes from remote
def pull_latest_changes(repo_url: str = GITHUB_input_URL, download_dir: str = CODE_OUTPUT_DIR):
    """
    Downloads a GitHub repository to the specified directory.
    
    Args:
        repo_url: URL of the GitHub repository to download
        download_dir: Directory to save the repository contents
            - Can be a local directory path or a GCS path (gs://)
    
    Returns:
        str: Message indicating success or failure
    """
    try:
        print(f"Attempting to download from {repo_url} to {download_dir}")
        
        # Prepare authenticated URL
        auth_url = repo_url
        if repo_url.startswith(BASE_GITHUB_URL):
            auth_url = auth_url.replace(BASE_GITHUB_URL, AUTH_GITHUB_URL)
        
        # Check if the download directory is a GCS path
        if download_dir.startswith("gs://"):
            # Create a temporary directory for cloning
            with tempfile.TemporaryDirectory() as temp_dir:
                print(f"Created temporary directory: {temp_dir}")
                
                # Extract repo name from URL to use as folder name
                repo_name = repo_url.split("/")[-1]
                if repo_name == "":
                    repo_name = repo_url.split("/")[-2]
                
                # Clone the repository to the temporary directory
                repo_path = os.path.join(temp_dir, repo_name)
                # Normalize path to use forward slashes for Git
                repo_path = repo_path.replace('\\', '/')
                try:
                    # Handle different GitHub URL formats
                    if "/tree/" in repo_url:
                        # URL is to a specific branch
                        auth_base_url = auth_url.split("/tree/")[0]
                        branch = repo_url.split("/tree/")[1]
                        git_env = os.environ.copy()
                        Repo.clone_from(auth_base_url, repo_path, branch=branch, env=git_env)
                    else:
                        # URL is to the repository root
                        git_env = os.environ.copy()
                        Repo.clone_from(auth_url, repo_path, env=git_env)
                    
                    print(f"Successfully cloned repo to {repo_path}")
                    
                    # Upload the repository contents to GCS
                    gcs_fs = gcsfs.GCSFileSystem()
                    bucket_path = download_dir.replace("gs://", "")
                    
                    for root, dirs, files in os.walk(repo_path):
                        for file in files:
                            local_file_path = os.path.join(root, file)
                            # Normalize path to use forward slashes
                            local_file_path = local_file_path.replace('\\', '/')
                            # Calculate the relative path within the repo
                            rel_path = os.path.relpath(local_file_path, repo_path)
                            # Ensure forward slashes for GCS paths
                            rel_path = rel_path.replace('\\', '/')
                            # Construct the GCS destination path
                            gcs_file_path = f"{bucket_path}/{rel_path}"
                            
                            # Create directories if needed
                            gcs_dir_path = f"/gcs/{bucket_path}/{os.path.dirname(rel_path)}"
                            gcs_dir_path = gcs_dir_path.replace('\\', '/')
                            os.makedirs(gcs_dir_path, exist_ok=True)
                            
                            # Upload the file
                            gcs_fs.put(local_file_path, gcs_file_path)
                    
                    return f"Successfully downloaded repository to GCS path: {download_dir}"
                
                except GitCommandError as e:
                    return f"Git error: {str(e)}"
                except Exception as e:
                    return f"Error uploading to GCS: {str(e)}"
        else:
            # Local directory path
            # Create the directory if it doesn't exist
            os.makedirs(download_dir, exist_ok=True)
            
            # Extract repo name from URL to use as folder name
            repo_name = repo_url.split("/")[-1]
            if repo_name == "":
                repo_name = repo_url.split("/")[-2]
            
            repo_path = os.path.join(download_dir, repo_name)
            # Normalize path to use forward slashes for Git
            repo_path = repo_path.replace('\\', '/')
            
            # Remove existing directory if it exists
            if os.path.exists(repo_path):
                shutil.rmtree(repo_path)
            
            try:
                # Handle different GitHub URL formats
                if "/tree/" in repo_url:
                    # URL is to a specific branch
                    auth_base_url = auth_url.split("/tree/")[0]
                    branch = repo_url.split("/tree/")[1]
                    git_env = os.environ.copy()
                    Repo.clone_from(auth_base_url, repo_path, branch=branch, env=git_env)
                else:
                    # URL is to the repository root
                    git_env = os.environ.copy()
                    Repo.clone_from(auth_url, repo_path, env=git_env)
                
                return f"Successfully downloaded repository to local path: {repo_path}"
            
            except GitCommandError as e:
                return f"Git error: {str(e)}"
    
    except Exception as e:
        return f"Error downloading repository: {str(e)}"


# Pushes all local changes with auto commit
def push_changes(branch: Optional[str] = None):
    try:
        is_gcs = CODE_OUTPUT_DIR.startswith("gs://")
        fs = gcsfs.GCSFileSystem() if is_gcs else None
        git_dir = CODE_OUTPUT_DIR

        # If GCS, download to temp dir
        if is_gcs:
            # Use a unique temp dir for each operation
            with tempfile.TemporaryDirectory(prefix="temp_git_push_") as temp_dir:
                # First, clone the target repository to get Git metadata
                auth_repo_url = GITHUB_REPO_URL.replace(
                    "https://", f"https://{GITHUB_USERNAME}:{GITHUB_TOKEN}@"
                )
                
                # Clone the repository first to get the Git structure
                try:
                    repo = Repo.clone_from(auth_repo_url, temp_dir)
                    # If branch is specified, check it out
                    if branch:
                        repo.git.checkout(branch)
                except Exception as e:
                    print(f"[ERROR] Failed to clone repository: {e}")
                    return
                
                # Now download all files from GCS and override the repo files
                for path in fs.ls(CODE_OUTPUT_DIR):
                    if fs.isdir(path):
                        continue
                        
                    rel_path = path.replace(CODE_OUTPUT_DIR + "/", "")
                    if not rel_path:  # Skip the root directory
                        continue
                        
                    local_path = os.path.join(temp_dir, rel_path)
                    # Create directories if they don't exist
                    os.makedirs(os.path.dirname(local_path), exist_ok=True)
                    # Copy file from GCS to local
                    with fs.open(path, "rb") as fsrc, open(local_path, "wb") as fdst:
                        fdst.write(fsrc.read())

                git_dir = temp_dir

                os.chdir(git_dir)

                # Add all files
                subprocess.run(["git", "add", "."], check=True)

                # Commit changes
                commit_result = subprocess.run(
                    ["git", "commit", "-m", "Automated push from script"],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    text=True
                )

                if commit_result.returncode != 0:
                    if "nothing to commit" in commit_result.stderr.lower() or "up to date" in commit_result.stdout.lower():
                        print("[INFO] No changes to commit.")
                    else:
                        print(f"[ERROR] Commit failed: {commit_result.stderr.strip()} {commit_result.stdout.strip()}")
                    return

                # Detect branch if not provided
                if not branch:
                    result = subprocess.run(
                        ["git", "rev-parse", "--abbrev-ref", "HEAD"],
                        capture_output=True,
                        text=True,
                        check=True
                    )
                    branch = result.stdout.strip()

                # Push changes
                subprocess.run(["git", "push", "--force", "-u", "origin", branch], check=True)
                print(f"[SUCCESS] Changes pushed to repository: {GITHUB_REPO_URL} on branch '{branch}'")
        else:
            # Local filesystem
            if not os.path.isdir(git_dir):
                print(f"[ERROR] Git directory does not exist: {git_dir}")
                return

            # Embed credentials into the remote URL
            auth_repo_url = GITHUB_REPO_URL.replace(
                "https://", f"https://{GITHUB_USERNAME}:{GITHUB_TOKEN}@"
            )

            os.chdir(git_dir)

            # Set remote with auth
            subprocess.run(["git", "remote", "set-url", "origin", auth_repo_url], check=True)
            subprocess.run(["git", "add", "."], check=True)

            # Commit changes
            commit_result = subprocess.run(
                ["git", "commit", "-m", "Automated push from script"],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True
            )

            if commit_result.returncode != 0:
                if "nothing to commit" in commit_result.stderr.lower() or "up to date" in commit_result.stdout.lower():
                    print("[INFO] No changes to commit.")
                else:
                    print(f"[ERROR] Commit failed: {commit_result.stderr.strip()} {commit_result.stdout.strip()}")
                return

            # Detect branch if not provided
            if not branch:
                result = subprocess.run(
                    ["git", "rev-parse", "--abbrev-ref", "HEAD"],
                    capture_output=True,
                    text=True,
                    check=True
                )
                branch = result.stdout.strip()

            # Push changes
            subprocess.run(["git", "push", "--force", "-u", "origin", branch], check=True)
            print(f"[SUCCESS] Changes pushed to repository: {GITHUB_REPO_URL} on branch '{branch}'")

    except subprocess.CalledProcessError as e:
        print(f"[ERROR] Git command failed: {e}")
    except Exception as e:
        print(f"[ERROR] Unexpected error: {e}")


# Agent Definition
github_download_agent = Agent(
    name="github_download_agent",
    model=claude_llm,
    description="Download a github repository",
    instruction=(f"You are a repository download agent. You will use download_github_repo tool to download github repo. You are given a github repository URL: {GITHUB_input_URL}. Clone the repository into the specified directory: {DOWNLOAD_DIR}."),
    tools=[download_github_repo],
)

github_pull_agent = Agent(
    name="github_pull_agent",
    model=claude_llm,
    description="GitHub pulling agent.",
    instruction=f"You are a github pulling agent. You will use pull_latest_changes tool to pull all the files from repository and store it in predefinced directory {CODE_OUTPUT_DIR}",
    tools=[pull_latest_changes],
)

github_push_agent = Agent(
    name="github_push_agent",
    model=claude_llm,
    description="GitHub pushing agent.",
    instruction=f"""You are a github pushing agent 
    You will ask for a confirmation before pushing the changes.
    You will say Review the changes and confirm and once they confirm, 
    you will push the changes to the repository.
    You will masterfully use the push_changes tool to push the files in {CODE_OUTPUT_DIR} to the github repository
    """,
    tools=[push_changes],
)