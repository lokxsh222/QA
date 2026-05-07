import sys
import vertexai
import os
# Remove the dotenv import and load_dotenv() call if you're relying on shell exports
# from dotenv import load_dotenv # <-- REMOVE THIS LINE
import vertexai
from vertexai import agent_engines
from setuptools import find_packages
from super_flow_agent.agent import super_flow_agent

# load_dotenv() # <-- REMOVE OR COMMENT OUT THIS LINE

# GCP Configuration
# Access environment variables directly using os.environ.get()
# Provide default values if the environment variables might not always be set
PROJECT = os.environ.get("DEFAULT_VERTEXAI_PROJECT", "photon-ai-prj")
LOCATION = os.environ.get("DEFAULT_VERTEXAI_LOCATION", "us-central1")
STAGING_BUCKET = os.environ.get("STAGING_BUCKET", "gs://photonaipro") # Assuming STAGING_BUCKET might also be an env var

vertexai.init(
    project=PROJECT,
    location=LOCATION,
    staging_bucket=STAGING_BUCKET,
)

# You can also get other variables like this:
GEMINI_MODEL = os.environ.get("GEMINI_MODEL")
OUTPUT_DIR = os.environ.get("OUTPUT_DIR")
INPUT_DIR = os.environ.get("INPUT_DIR")
CLAUDE_MODEL = os.environ.get("CLAUDE_MODEL")

print(f"DEBUG: GEMINI_MODEL: {GEMINI_MODEL}")
print(f"DEBUG: OUTPUT_DIR: {OUTPUT_DIR}")
print(f"DEBUG: INPUT_DIR: {INPUT_DIR}")
print(f"DEBUG: CLAUDE_MODEL: {CLAUDE_MODEL}")
print(f"DEBUG: DEFAULT_VERTEXAI_PROJECT: {PROJECT}")
print(f"DEBUG: DEFAULT_VERTEXAI_LOCATION: {LOCATION}")
print(f"DEBUG: STAGING_BUCKET: {STAGING_BUCKET}")

DISPLAY_NAME = "2107 Demo Agent with QE metrics correction"
DESCRIPTION = "2107 Demo Agent with QE metrics correction and improved flow_data handling"

# Requirements
requirements_file = "requirements.txt"

# Find local packages
packages = find_packages(where=".")

# Deploy
try:
    remote_agent = agent_engines.create(
        super_flow_agent,
        requirements=requirements_file,
        display_name=DISPLAY_NAME,
        description=DESCRIPTION,
        extra_packages=packages
    )
    print(f"Deployment successful! Agent ID: {remote_agent.name}")
except Exception as e:
    print(f"Deployment failed: {e}")

