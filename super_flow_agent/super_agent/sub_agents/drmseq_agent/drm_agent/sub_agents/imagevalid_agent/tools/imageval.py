import os
import json
import cv2
import numpy as np
import requests
import warnings
from pathlib import Path
from deepface import DeepFace
from .paths import CONTRACT_IMAGES_DIR, WEBAGENT_JSON_PATH, OUTPUT_JSON_PATH
from .paths import HEADERS

warnings.filterwarnings("ignore")
os.environ["TF_CPP_MIN_LOG_LEVEL"] = "3"
import logging
logging.getLogger("tensorflow").setLevel(logging.ERROR)

SIMILARITY_THRESHOLD = 0.3  

def get_deepface_embeddings(img, img_name=""):
    for backend in ['retinaface', 'opencv', 'mtcnn', 'ssd']:
        try:
            if len(img.shape) == 2:
                img_rgb = cv2.cvtColor(img, cv2.COLOR_GRAY2RGB)
            elif img.shape[2] == 4:
                img_rgb = cv2.cvtColor(img, cv2.COLOR_BGRA2RGB)
            else:
                img_rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
            result = DeepFace.represent(
                img_path=img_rgb,
                enforce_detection=True,
                detector_backend=backend,
                model_name='ArcFace'
            )
            if result and isinstance(result, list):
                return [r["embedding"] for r in result]
        except Exception:
            continue
    return []
def get_embeddings_from_path(img_path):
    img_path_str = str(img_path)
    if img_path_str.startswith("gs://"):
        from google.cloud import storage
        import io
        try:
            bucket_name, blob_name = img_path_str.replace("gs://", "").split("/", 1)
            client = storage.Client()
            bucket = client.bucket(bucket_name)
            blob = bucket.blob(blob_name)
            img_bytes = blob.download_as_bytes()
            arr = np.asarray(bytearray(img_bytes), dtype=np.uint8)
            img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            if img is None:
                print(f"Failed to decode image from {img_path_str}")
                return []
        except Exception as e:
            print(f"Error reading image from GCS path {img_path_str}: {e}")
            return []
    else:
        img = cv2.imread(img_path_str)
        if img is None:
            print(f"Failed to read image from {img_path_str}")
            return []
    return get_deepface_embeddings(img, img_name=img_path_str)

def get_embeddings_from_url(url):
    try:
        resp = requests.get(url, timeout=10, headers=HEADERS, verify=False)
        arr = np.asarray(bytearray(resp.content), dtype=np.uint8)
        img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if img is None:
            return []
        return get_deepface_embeddings(img, img_name=url)
    except Exception:
        return []

def cosine_similarity(a, b):
    a = np.array(a)
    b = np.array(b)
    return np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b))

def imageval_agent():
    contract_images = []
    
    if str(CONTRACT_IMAGES_DIR).startswith("gs://"):
        from google.cloud import storage
        client = storage.Client()
        bucket_name = CONTRACT_IMAGES_DIR.split("/")[2]
        prefix = "/".join(CONTRACT_IMAGES_DIR.split("/")[3:])
        bucket = client.bucket(bucket_name)
        blobs = bucket.list_blobs(prefix=prefix)
        for blob in blobs:
            if not blob.name.endswith("/"):  # ignore folders
                contract_images.append(f"gs://{bucket_name}/{blob.name}")
    else:
        contract_images = sorted(Path(CONTRACT_IMAGES_DIR).glob("*"))

    if str(WEBAGENT_JSON_PATH).startswith("gs://"):
        from google.cloud import storage
        import io
        gcs_path = str(WEBAGENT_JSON_PATH)
        bucket_name = gcs_path.split("/")[2]
        blob_name = "/".join(gcs_path.split("/")[3:])
        client = storage.Client()
        bucket = client.bucket(bucket_name)
        blob = bucket.blob(blob_name)
        data = blob.download_as_bytes()
        web_faces = json.load(io.BytesIO(data))
    else:
        with open(WEBAGENT_JSON_PATH, "r", encoding="utf-8") as f:
            web_faces = json.load(f)
 
    web_embeddings = []
    for web_face in web_faces:
        web_url = web_face["image_url"]
        encs = get_embeddings_from_url(web_url)
        if encs:
            web_embeddings.append((web_url, encs))

    results = []
    for img_path in contract_images:
        img_name = Path(img_path).name  
        contract_embs = get_embeddings_from_path(img_path)
        matches = []
        if contract_embs:
            for web_url, web_embs in web_embeddings:
                for ce in contract_embs:
                    for we in web_embs:
                        sim = cosine_similarity(ce, we)
                        if sim > SIMILARITY_THRESHOLD:
                            matches.append(web_url)
                            break
                    if matches and matches[-1] == web_url:
                        break
        results.append({
            "image_name": img_name,
            "matching_urls": matches
        })
    
    if str(OUTPUT_JSON_PATH).startswith("gs://"):
        from google.cloud import storage
        import io

        json_buffer = io.StringIO()
        json.dump(results, json_buffer, indent=4, ensure_ascii=False)
        json_buffer.seek(0)

        gcs_path = str(OUTPUT_JSON_PATH)
        bucket_name = gcs_path.split("/")[2]
        blob_name = "/".join(gcs_path.split("/")[3:])

        client = storage.Client()
        bucket = client.bucket(bucket_name)
        blob = bucket.blob(blob_name)
        blob.upload_from_string(json_buffer.getvalue(), content_type="application/json")
        print(f" JSON saved to GCS: {gcs_path}")
    else:
        with open(OUTPUT_JSON_PATH, "w", encoding="utf-8") as f:
            json.dump(results, f, indent=4)
        print(f" JSON saved: {OUTPUT_JSON_PATH}")
    return results