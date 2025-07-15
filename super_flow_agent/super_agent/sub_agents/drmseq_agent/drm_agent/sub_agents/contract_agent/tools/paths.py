import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()

from google.cloud import storage

# Initialize GCS client
storage_client = storage.Client()

def is_gcs_path(path_str):
    return path_str.startswith("gs://")

def create_gcs_folder(gcs_path):
    bucket_name, *blob_parts = gcs_path.replace("gs://", "").split("/", 1)
    folder_prefix = blob_parts[0] + "/" if blob_parts else ""
    bucket = storage_client.bucket(bucket_name)
    blob = bucket.blob(folder_prefix)
    blob.upload_from_string('')  # Creates an empty "folder" blob

# Get environment variables
# DRM_INPUT_DIR_STR = os.getenv("DRM_INPUT_DIR", "gs://default/fallback/input/path")
# DRM_INPUT_DIR_STR = os.getenv("DRM_INPUT_DIR", "gs://codestorage-development/PhotonAI_Agents/generated_input/drm_input")
DRM_OUTPUT_DIR_STR="gs://codestorage-development/PhotonAI_Agents/generated_output/drm_output"
DRM_INPUT_DIR_STR="gs://codestorage-development/PhotonAI_Agents/input_folder/drm_input"
# DRM_INPUT_DIR_STR = os.getenv("DRM_INPUT_DIR", "gs://default/fallback/input/path")
# DRM_OUTPUT_DIR_STR = os.getenv("DRM_OUTPUT_DIR", "gs://default/fallback/output/path")
#DRM_OUTPUT_DIR_STR = os.getenv("DRM_OUTPUT_DIR", "gs://default/fallback/output/path")
GEMINI_MODEL = "gemini-2.5-flash-preview-05-20"

# Handle INPUT_CONTRACT_DIR
if is_gcs_path(DRM_INPUT_DIR_STR):
    INPUT_CONTRACT_DIR = DRM_INPUT_DIR_STR + "/sample_contracts"  # str
    create_gcs_folder(INPUT_CONTRACT_DIR)
else:
    DRM_INPUT_DIR = Path(DRM_INPUT_DIR_STR)
    INPUT_CONTRACT_DIR = DRM_INPUT_DIR / "sample_contracts"       # Path
    DRM_INPUT_DIR.mkdir(parents=True, exist_ok=True)
    INPUT_CONTRACT_DIR.mkdir(parents=True, exist_ok=True)

# Handle OUTPUT_CONTRACT_DIR and IMAGE_OUTPUT_DIR as subfolder
if is_gcs_path(DRM_OUTPUT_DIR_STR):
    OUTPUT_DIR = DRM_OUTPUT_DIR_STR + "/output_contract"          # str
    IMAGE_OUTPUT_DIR = OUTPUT_DIR + "/images"                     # str
    METADATA_JSON = OUTPUT_DIR + "/metadata.json"                 # str
    create_gcs_folder(OUTPUT_DIR)
    create_gcs_folder(IMAGE_OUTPUT_DIR)
else:
    DRM_OUTPUT_DIR = Path(DRM_OUTPUT_DIR_STR)
    OUTPUT_DIR = DRM_OUTPUT_DIR / "output_contract"               # Path
    IMAGE_OUTPUT_DIR = OUTPUT_DIR / "images"                      # Path
    METADATA_JSON = OUTPUT_DIR / "metadata.json"                  # Path
    DRM_OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    IMAGE_OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

def get_image_output_path(filename):
    """
    Returns the full output path for an image, using only its filename
    (no directory components), handling both GCS and local outputs.
    """
    filename_only = Path(filename).stem

    if is_gcs_path(DRM_OUTPUT_DIR_STR):
        # IMAGE_OUTPUT_DIR is expected to be a GCS folder path (str)
        return IMAGE_OUTPUT_DIR + "/" + filename_only
    else:
        # IMAGE_OUTPUT_DIR is expected to be a local Path object
        return IMAGE_OUTPUT_DIR / filename_only

# def get_image_output_path(filename):
#     """
#     Returns only the image filename as output.
#     """
#     return filename

# # def get_image_output_path(filename):
# #     """
# #     Returns the full path for an image output, handling both GCS and local.
# #     """
# #     if is_gcs_path(DRM_OUTPUT_DIR_STR):
# #         return IMAGE_OUTPUT_DIR + "/" + filename  # str concat for GCS
# #     else:
# #         return IMAGE_OUTPUT_DIR / filename        # Path for local

def get_metadata_json_path():
    """
    Returns the full path for the metadata JSON file, handling both GCS and local.
    """
    if is_gcs_path(DRM_OUTPUT_DIR_STR):
        return METADATA_JSON  # str for GCS
    else:
        return METADATA_JSON  # Path for local


# Example usage:
# img_path = get_image_output_path("my_image.png")


# Initialize GCS client
# storage_client = storage.Client()

# def is_gcs_path(path_str):
#     return path_str.startswith("gs://")

# def create_gcs_folder(gcs_path):
#     bucket_name, *blob_parts = gcs_path.replace("gs://", "").split("/", 1)
#     folder_prefix = blob_parts[0] + "/" if blob_parts else ""
#     bucket = storage_client.bucket(bucket_name)
#     blob = bucket.blob(folder_prefix)
#     blob.upload_from_string('')  # Creates an empty "folder" blob

# # Get environment variables
# DRM_INPUT_DIR_STR = os.getenv("DRM_INPUT_DIR", "gs://default/fallback/input/path")
# DRM_OUTPUT_DIR_STR = os.getenv("DRM_OUTPUT_DIR", "gs://default/fallback/output/path")
# GEMINI_MODEL = os.getenv("GEMINI_MODEL")

# # Handle INPUT_CONTRACT_DIR
# if is_gcs_path(DRM_INPUT_DIR_STR):
#     INPUT_CONTRACT_DIR = DRM_INPUT_DIR_STR + "/sample_contracts"
#     create_gcs_folder(INPUT_CONTRACT_DIR)
# else:
#     DRM_INPUT_DIR = Path(DRM_INPUT_DIR_STR)
#     INPUT_CONTRACT_DIR = DRM_INPUT_DIR / "sample_contracts"
#     DRM_INPUT_DIR.mkdir(parents=True, exist_ok=True)
#     INPUT_CONTRACT_DIR.mkdir(parents=True, exist_ok=True)

# # Handle OUTPUT_CONTRACT_DIR
# if is_gcs_path(DRM_OUTPUT_DIR_STR):
#     OUTPUT_DIR = DRM_OUTPUT_DIR_STR + "/output_contract"
#     IMAGE_OUTPUT_DIR = OUTPUT_DIR + "/images"
#     METADATA_JSON = OUTPUT_DIR + "/metadata.json"
    
#     create_gcs_folder(OUTPUT_DIR)
#     create_gcs_folder(IMAGE_OUTPUT_DIR)
# else:
#     DRM_OUTPUT_DIR = Path(DRM_OUTPUT_DIR_STR)
#     OUTPUT_DIR = DRM_OUTPUT_DIR / "output_contract"
#     IMAGE_OUTPUT_DIR = OUTPUT_DIR / "images"
#     MAGE_OUTPUT_DIR = OUTPUT_DIR
#     METADATA_JSON = OUTPUT_DIR / "metadata.json"

#     DRM_OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
#     OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
#     IMAGE_OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


# DRM_INPUT_DIR = Path(os.getenv("DRM_INPUT_DIR", "default/fallback/input/path"))
# DRM_OUTPUT_DIR = Path(os.getenv("DRM_OUTPUT_DIR", "default/fallback/output/path"))
# GEMINI_MODEL = os.getenv("GEMINI_MODEL")

# INPUT_CONTRACT_DIR = DRM_INPUT_DIR / "sample_contracts"
# OUTPUT_DIR = DRM_OUTPUT_DIR / "output_contract"
# IMAGE_OUTPUT_DIR = DRM_OUTPUT_DIR / "output_contract" / "images"
# METADATA_JSON = OUTPUT_DIR / "metadata.json"

# DRM_INPUT_DIR.mkdir(parents=True, exist_ok=True)
# DRM_OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
# OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
# IMAGE_OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

