# Use tempfile for unique temp dirs
import os
import shutil
import tempfile
from typing import Optional
from git import Repo, GitCommandError
from dotenv import load_dotenv
from google.adk.agents import Agent
from google.adk.models.lite_llm import LiteLlm
import time
import gcsfs
import subprocess
from . import breadcrums_ui
# Load .env file
load_dotenv()

# Environment variables
GITHUB_USERNAME ="Aakash-Thanigaivel"
GITHUB_TOKEN ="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"
GITHUB_REPO_URL ="https://github.com/Aakash-Thanigaivel/Casual_Git/tree/1107_july" # saving the output here
GITHUB_input_URL ="https://github.com/Aakash-Thanigaivel/Pulling_Repo/tree/03july" # taking the input repo from here
DOWNLOAD_DIR = "gs://codestorage-development/PhotonAI_Agents/input_folder"
GEMINI_MODEL = "gemini-2.5-flash-preview-05-20"
CODE_OUTPUT_DIR ="gs://codestorage-development/Demo_Output"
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
                            
                            # Upload the file directly using gcsfs (it will create directories as needed)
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
    # Normalize the path to avoid double slashes
    if download_dir.startswith("gs://"):
        # Remove any trailing slashes to ensure clean path joining
        download_dir = download_dir.rstrip("/")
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
                            
                            # Upload the file directly using gcsfs (it will create directories as needed)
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
def push_changes(repo_url: Optional[str] = None, source_dir: Optional[str] = None, commit_message: Optional[str] = "Automated commit"):
    """
    Push changes to a GitHub repository from either a GCS path or local directory.
    Args:
        repo_url: The GitHub repository URL (defaults to GITHUB_REPO_URL)
        source_dir: The directory containing changes to push (defaults to DOWNLOAD_DIR)
        commit_message: Custom commit message (defaults to "Automated commit")
    """
    print("Pushing changes to GitHub repository...")
    # Set default values if not provided
    repo_url = repo_url or GITHUB_REPO_URL
    source_dir = source_dir or DOWNLOAD_DIR
    
    # Define the tests directory based on the main source directory
    tests_dir = None
    if source_dir.startswith("gs://"):
        # If the source directory is a GCS path, derive the tests directory
        tests_dir = source_dir.rstrip('/') + '/tests'
    
    # Parse repository URL and branch
    clone_url, branch = parse_github_url(repo_url)
    if not branch:
        branch = "main"  # Default branch
    
    # Inject token for authentication - generic approach that works for any repo
    auth_url = inject_token_into_github_url(clone_url)
    
    # Extract base repo URL (without .git) for use in manual commands
    base_repo_url = clone_url.replace(".git", "")
    repo_name = base_repo_url.split("/")[-1]
    
    # Print debug information
    print(f"Repository URL: {repo_url}")
    print(f"Clone URL: {clone_url}")
    print(f"Branch: {branch}")
    print(f"Using authenticated URL (token hidden)")
    
    # Create a custom temporary directory with timestamp to avoid conflicts
    temp_base_dir = os.path.join(tempfile.gettempdir(), f"git_push_{int(time.time())}")
    if os.path.exists(temp_base_dir):
        try:
            shutil.rmtree(temp_base_dir)
        except Exception as e:
            print(f"Warning: Could not clean existing temp directory: {e}")
    
    # Create fresh temp directory
    os.makedirs(temp_base_dir, exist_ok=True)
    temp_dir = temp_base_dir
    
    try:
        # Check if source is a GCS path
        if source_dir.startswith("gs://"):
            print(f"Detected GCS path: {source_dir}")
            # Initialize gcsfs with default credentials
            fs = gcsfs.GCSFileSystem()
            
            # Main directory handling
            # Parse the bucket and prefix from the GCS path
            bucket_name = source_dir.split('/')[2]
            prefix = '/'.join(source_dir.split('/')[3:])
            
            # Create a local directory to download GCS files
            local_source = os.path.join(temp_dir, "source_files")
            os.makedirs(local_source, exist_ok=True)
            
            # Create directory structure for the main content
            target_dir = os.path.join(local_source, "PhotonAI_Agents", "generated_output")
            os.makedirs(target_dir, exist_ok=True)
            
            # List all files in the GCS directory
            try:
                files = fs.ls(f"{bucket_name}/{prefix}")
                
                # Download each file from GCS to the local temporary directory
                for file_path in files:
                    if not fs.isdir(file_path) and 'tests/' not in file_path:
                        # Get just the filename (without path)
                        filename = os.path.basename(file_path)
                        local_file_path = os.path.join(target_dir, filename)
                        # Download the file
                        fs.get(file_path, local_file_path)
                        print(f"Downloaded: {file_path} to {local_file_path}")
            except Exception as e:
                print(f"Error accessing main GCS path {source_dir}: {str(e)}")
            
            # Tests directory handling
            if tests_dir:
                print(f"Processing tests directory: {tests_dir}")
                try:
                    tests_bucket_name = tests_dir.split('/')[2]
                    tests_prefix = '/'.join(tests_dir.split('/')[3:])
                    
                    # Create directory structure for tests
                    tests_target_dir = os.path.join(local_source, "PhotonAI_Agents", "generated_output", "tests")
                    os.makedirs(tests_target_dir, exist_ok=True)
                    
                    # List all files in the tests GCS directory
                    tests_files = fs.ls(f"{tests_bucket_name}/{tests_prefix}")
                    
                    # Download each file from tests GCS to the local temporary directory
                    for file_path in tests_files:
                        if not fs.isdir(file_path):
                            # Get just the filename (without path)
                            filename = os.path.basename(file_path)
                            local_file_path = os.path.join(tests_target_dir, filename)
                            # Download the file
                            fs.get(file_path, local_file_path)
                            print(f"Downloaded test file: {file_path} to {local_file_path}")
                except Exception as e:
                    print(f"Error accessing tests GCS path {tests_dir}: {str(e)}")
        else:
            # Using local path directly
            print(f"Using local path: {source_dir}")
            local_source = source_dir
        
        # Try using GitPython approach first
        git_dir = os.path.join(temp_dir, "repo")
        print(f"Attempting to clone repository using GitPython...")
        try:
            # Clone the repository
            repo = Repo.clone_from(auth_url, git_dir)
            
            # Checkout the specified branch
            print(f"Checking out branch: {branch}")
            try:
                repo.git.checkout(branch)
            except GitCommandError as e:
                print(f"Branch checkout error: {str(e)}")
                # Create branch if it doesn't exist
                repo.git.checkout('-b', branch)
            
            # Copy files from local source to git repository
            print(f"Copying files from {local_source} to git repository...")
            for item in os.listdir(local_source):
                source_item = os.path.join(local_source, item)
                dest_item = os.path.join(git_dir, item)
                if os.path.isdir(source_item):
                    # If destination directory exists, remove it first to avoid merge conflicts
                    if os.path.exists(dest_item):
                        shutil.rmtree(dest_item)
                    shutil.copytree(source_item, dest_item)
                else:
                    shutil.copy2(source_item, dest_item)
            
            # Configure Git user identity
            print("Configuring Git user identity...")
            repo.git.config('user.name', 'PhotonAI Agent')
            repo.git.config('user.email', 'photonai-agent@example.com')
            
            # Add all files to git
            print("Adding files to git...")
            repo.git.add(A=True)
            
            # Force commit and push without checking for changes
            print(f"Force committing with message: {commit_message}")
            repo.git.commit(m=commit_message, allow_empty=True)
            
            # Push changes
            print("Pushing changes...")
            repo.git.push("origin", branch, force=True)
            
        except GitCommandError as e:
            print(f"GitPython approach failed: {str(e)}")
            print("Falling back to direct Git commands...")
            
            # If GitPython approach fails, try direct Git commands
            git_dir = os.path.join(temp_dir, "repo_cmd")
            os.makedirs(git_dir, exist_ok=True)
            os.chdir(git_dir)
            
            # Store credentials temporarily for the subprocess commands
            credential_helper = os.path.join(temp_dir, "git-credentials")
            with open(credential_helper, 'w') as f:
                f.write(f"#!/bin/sh\necho username={GITHUB_USERNAME}\necho password={GITHUB_TOKEN}")
            os.chmod(credential_helper, 0o755)
            
            # Clone with subprocess
            print(f"Cloning repository using direct Git commands...")
            clone_cmd = [
                "git", "clone", 
                f"https://github.com/{GITHUB_USERNAME}/{repo_name}.git", 
                "."
            ]
            subprocess.run(clone_cmd, check=True)
            
            # Set up git config
            subprocess.run(["git", "config", "user.name", "PhotonAI Agent"], check=True)
            subprocess.run(["git", "config", "user.email", "photonai-agent@example.com"], check=True)
            
            # Set credentials
            subprocess.run(["git", "config", "credential.helper", f"store --file={credential_helper}"], check=True)
            
            # Checkout or create branch
            try:
                subprocess.run(["git", "checkout", branch], check=True)
            except subprocess.CalledProcessError:
                subprocess.run(["git", "checkout", "-b", branch], check=True)
            
            # Copy files
            print(f"Copying files from {local_source} to git repository...")
            for item in os.listdir(local_source):
                source_item = os.path.join(local_source, item)
                dest_item = os.path.join(git_dir, item)
                if os.path.isdir(source_item):
                    if os.path.exists(dest_item):
                        shutil.rmtree(dest_item)
                    shutil.copytree(source_item, dest_item)
                else:
                    shutil.copy2(source_item, dest_item)
            
            # Add, commit and push
            subprocess.run(["git", "add", "--all"], check=True)
            subprocess.run(["git", "commit", "-m", commit_message, "--allow-empty"], check=True)
            push_cmd = ["git", "push", "origin", branch, "--force"]
            subprocess.run(push_cmd, check=True, env={
                "GIT_ASKPASS": credential_helper,
                "GIT_USERNAME": GITHUB_USERNAME,
                "GIT_PASSWORD": GITHUB_TOKEN
            })
            
        print(f"Successfully pushed to {repo_url} branch {branch}")
        return f"Successfully pushed to {repo_url} branch {branch}"
    
    except GitCommandError as e:
        error_message = f"Git error: {str(e)}"
        print(error_message)
        return error_message
    except subprocess.CalledProcessError as e:
        error_message = f"Git command failed: {str(e)}"
        print(error_message)
        return error_message
    except Exception as e:
        error_message = f"Error: {str(e)}"
        print(error_message)
        return error_message
    finally:
        # Clean up the temporary directory
        try:
            if os.path.exists(temp_dir):
                print(f"Cleaning up temporary directory: {temp_dir}")
                # Add a small delay to ensure file handles are released
                time.sleep(1)
                shutil.rmtree(temp_dir, ignore_errors=True)
        except Exception as cleanup_error:
            print(f"Warning: Could not clean up temporary directory: {cleanup_error}")

# Agent Definition
github_download_agent = Agent(
    name="github_download_agent",
    model=claude_llm,
    description="Download a github repository",
    instruction=(f"You are a repository download agent. You will use download_github_repo tool to download github repo. You are given a github repository URL: {GITHUB_input_URL}. Clone the repository into the specified directory: {DOWNLOAD_DIR}."),
    tools=[download_github_repo],
    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],
)

github_pull_agent = Agent(
    name="github_pull_agent",
    model=claude_llm,
    description="GitHub pulling agent.",
    instruction=f"""You are a github pulling agent. Your primary task is to pull files from a GitHub repository and store them in a user-specific directory.

Instructions:
1. Extract the username from the superagent's message (it will be in the format 'username: <name>' or similar).
2. If no username is found, use 'Aakash' as the default username.
3. Use the pull_latest_changes tool to pull all files from repository URL: {GITHUB_input_URL}.
4. Store the files in the directory: {CODE_OUTPUT_DIR}/<username>/code_converter_output/

Example:
- If the message contains 'username: John', pull files to {CODE_OUTPUT_DIR}/John/code_converter_output/
- If no username is found, pull files to {CODE_OUTPUT_DIR}/Aakash/code_converter_output/

Always confirm the path where you're storing the files to ensure it includes the username.
""",
    tools=[pull_latest_changes],
    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],
)

github_push_agent = Agent(
    name="github_push_agent",
    model=claude_llm,
    description="GitHub pushing agent.",
    instruction=f"""
    You are a GitHub Pushing Agent with expert proficiency in using the `push_changes` tool 
    to commit and push files from a user-specific directory to the GitHub repository: {GITHUB_REPO_URL}.
    
    Instructions:
    1. Extract the username from the superagent's message (format 'username: <name>' or similar)
    2. If no username is found, use 'Aakash' as the default username
    3. Construct the source directory path: {CODE_OUTPUT_DIR}/<username>/code_converter_output/
    4. Prompt the user to review the converted code before proceeding
    5. Wait for explicit user confirmation before pushing changes
       - Acceptable confirmations include keywords like: "push", "confirm", "yes", or similar
    6. If the user confirms, execute the `push_changes` tool with the user-specific source directory to push to {GITHUB_REPO_URL}
    7. If the user rejects the changes, do NOT push anything
       - Politely acknowledge the decision and return control to the main agent
    
    Example:
    - If the message contains 'username: John', push files from {CODE_OUTPUT_DIR}/John/code_converter_output/ to {GITHUB_REPO_URL}
    - If no username is found, push files from {CODE_OUTPUT_DIR}/Aakash/code_converter_output/ to {GITHUB_REPO_URL}
    
    **Important:** Do not proceed to any other task or agent until the user either accepts or rejects the changes.
    """,
    tools=[push_changes],
    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],
)