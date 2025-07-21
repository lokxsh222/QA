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

# GEMINI_MODEL = "gemini-2.5-flash-preview-05-20"
# DRM_INPUT_DIR_STR = os.getenv("DRM_INPUT_DIR", "gs://default/fallback/input/path")
# DRM_OUTPUT_DIR_STR = os.getenv("DRM_OUTPUT_DIR", "gs://default/fallback/output/path")
DRM_OUTPUT_DIR_STR="gs://codestorage-development/PhotonAI_Agents/generated_output/drm_output"
DRM_INPUT_DIR_STR="gs://codestorage-development/PhotonAI_Agents/drm_input"

if is_gcs_path(DRM_OUTPUT_DIR_STR):
    CONTRACT_IMAGES_DIR = DRM_OUTPUT_DIR_STR + "/output_contract/images"
    WEBAGENT_JSON_PATH = DRM_OUTPUT_DIR_STR + "/output_webagent/webagent.json"
    OUTPUT_DIR = DRM_OUTPUT_DIR_STR + "/output_imagevalid"
    OUTPUT_JSON_PATH = OUTPUT_DIR + "/matched_faces.json"
    
    # create_gcs_folder(CONTRACT_IMAGES_DIR)
    # create_gcs_folder(os.path.dirname(WEBAGENT_JSON_PATH))
    # create_gcs_folder(OUTPUT_DIR)
else:
    DRM_OUTPUT_DIR = Path(DRM_OUTPUT_DIR_STR)
    CONTRACT_IMAGES_DIR = DRM_OUTPUT_DIR / "output_contract" / "images"
    WEBAGENT_JSON_PATH = DRM_OUTPUT_DIR / "output_webagent" / "webagent.json"
    OUTPUT_DIR = DRM_OUTPUT_DIR / "output_imagevalid"
    OUTPUT_JSON_PATH = OUTPUT_DIR / "matched_faces.json"

    DRM_OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    CONTRACT_IMAGES_DIR.mkdir(parents=True, exist_ok=True)
    (WEBAGENT_JSON_PATH.parent).mkdir(parents=True, exist_ok=True)
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.5735.91 Safari/537.36",
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.9',
    'Accept-Encoding': 'gzip, deflate, br',
    'Accept-Language': 'en-US,en;q=0.9',
    'Connection': 'keep-alive',
    'Upgrade-Insecure-Requests': '1',
    'Referer': 'https://www.google.com/'
}
