"""Path configurations for stored procedure documentation agent."""
import os
from pathlib import Path

# Base directory - can be overridden by environment variables
BASE_DIR = Path(__file__).resolve().parents[6]

# Input/Output directories (support GCS and local paths)
INPUT_DIR = os.getenv("STORED_PROC_INPUT_DIR", "gs://codestorage-development/PhotonAI_Agents/input_folder")
OUTPUT_DIR = os.getenv("STORED_PROC_OUTPUT_DIR", "gs://codestorage-development/Demo_Output")
GITHUB_INPUT_DIR = os.getenv("STORED_PROC_GITHUB_INPUT", f"{INPUT_DIR}/stored_procedures")

# SQL file extensions to process
SQL_EXTENSIONS = ['.sql', '.prc', '.sp', '.pkg', '.pls']

