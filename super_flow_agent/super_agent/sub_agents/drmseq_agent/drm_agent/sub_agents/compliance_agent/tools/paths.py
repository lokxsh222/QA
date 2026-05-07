from pathlib import Path
import os
from dotenv import load_dotenv

load_dotenv()

import os
from pathlib import Path
from google.cloud import storage

storage_client = storage.Client()

def is_gcs_path(path_str):
    return path_str.startswith("gs://")

def create_gcs_folder(gcs_path):
    bucket_name, *blob_parts = gcs_path.replace("gs://", "").split("/", 1)
    folder_prefix = blob_parts[0] + "/" if blob_parts else ""
    bucket = storage_client.bucket(bucket_name)
    blob = bucket.blob(folder_prefix)
    blob.upload_from_string('')  
    
# GEMINI_MODEL = os.getenv("GEMINI_MODEL")
# DRM_INPUT_DIR_STR = "gs://default/fallback/input/path"
# DRM_OUTPUT_DIR_STR = "gs://default/fallback/output/path"
DRM_OUTPUT_DIR_STR="gs://codestorage-development/PhotonAI_Agents/generated_output/drm_output"
DRM_INPUT_DIR_STR="gs://codestorage-development/PhotonAI_Agents/drm_input"

if is_gcs_path(DRM_OUTPUT_DIR_STR):
    CONTRACT_METADATA_CSV_PATH = DRM_OUTPUT_DIR_STR + "/output_contract/metadata.json"
    IMAGE_MATCH_RESULTS_JSON_PATH = DRM_OUTPUT_DIR_STR + "/output_imagevalid/matched_faces.json"
    WEB_AGENT_JSON_PATH = DRM_OUTPUT_DIR_STR + "/output_webagent/webagent.json"
    OUTPUT_DIR = DRM_OUTPUT_DIR_STR + "/output_compliance"
    COMPLIANCE_REPORT_CSV_PATH = OUTPUT_DIR + "/compliance_report.csv"
    
    # create_gcs_folder(os.path.dirname(CONTRACT_METADATA_CSV_PATH))
    # create_gcs_folder(os.path.dirname(IMAGE_MATCH_RESULTS_JSON_PATH))
    # create_gcs_folder(os.path.dirname(WEB_AGENT_JSON_PATH))
    # create_gcs_folder(OUTPUT_DIR)
else:
    DRM_OUTPUT_DIR = Path(DRM_OUTPUT_DIR_STR)
    CONTRACT_METADATA_CSV_PATH = DRM_OUTPUT_DIR / "output_contract" / "metadata.json"
    IMAGE_MATCH_RESULTS_JSON_PATH = DRM_OUTPUT_DIR / "output_imagevalid" / "matched_faces.json"
    WEB_AGENT_JSON_PATH = DRM_OUTPUT_DIR / "output_webagent" / "webagent.json"
    OUTPUT_DIR = DRM_OUTPUT_DIR / "output_compliance"
    COMPLIANCE_REPORT_CSV_PATH = OUTPUT_DIR / "compliance_report.csv"

    DRM_OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    (CONTRACT_METADATA_CSV_PATH.parent).mkdir(parents=True, exist_ok=True)
    (IMAGE_MATCH_RESULTS_JSON_PATH.parent).mkdir(parents=True, exist_ok=True)
    (WEB_AGENT_JSON_PATH.parent).mkdir(parents=True, exist_ok=True)
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


