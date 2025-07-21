
import os
import json
import io
import requests
import warnings
from pathlib import Path
import numpy as np
from .paths import CONTRACT_IMAGES_DIR, WEBAGENT_JSON_PATH, OUTPUT_JSON_PATH
from .paths import HEADERS

import cv2

from deepface import DeepFace
from PIL import Image
def detect_faces_api(image_bytes, min_face_size=40):
    """
    Wrapper for OpenCV Haar Cascade face detection.
    Args:
        image_bytes: bytes of the image
        min_face_size: minimum face size to consider
    Returns:
        List of detected faces (dicts with facial_area, etc.)
    """
    try:
        face_cascade = cv2.CascadeClassifier(cv2.data.haarcascades + 'haarcascade_frontalface_default.xml')
        img_array = np.frombuffer(image_bytes, np.uint8)
        img_cv = cv2.imdecode(img_array, cv2.IMREAD_COLOR)
        if img_cv is None:
            return []
        gray = cv2.cvtColor(img_cv, cv2.COLOR_BGR2GRAY)
        faces = face_cascade.detectMultiScale(gray, 1.1, 4)
        result = []
        for (x, y, w, h) in faces:
            if w >= min_face_size and h >= min_face_size:
                result.append({
                    'facial_area': {'x': x, 'y': y, 'w': w, 'h': h}
                })
        return result
    except Exception:
        return []

def get_deepface_embeddings_api(img_bytes, model_name='ArcFace', detector_backend='retinaface', enforce_detection=True):
    """
    API wrapper for DeepFace.represent to get embeddings from image bytes.
    Args:
        img_bytes: bytes of the image (e.g., from file or URL)
        model_name: DeepFace model name
        detector_backend: DeepFace detector backend
        enforce_detection: whether to enforce face detection
    Returns:
        List of embeddings (list of lists)
    """
    try:
        pil_img = Image.open(io.BytesIO(img_bytes)).convert('RGB')
        result = DeepFace.represent(
            img_path=pil_img,
            enforce_detection=enforce_detection,
            detector_backend=detector_backend,
            model_name=model_name
        )
        if result and isinstance(result, list):
            return [r["embedding"] for r in result]
        return []
    except Exception:
        return []


def get_deepface_embeddings(img_bytes, img_name="", model_name='ArcFace', detector_backend='retinaface', enforce_detection=True):
    """
    Local DeepFace embedding extraction for testing.
    Args:
        img_bytes: bytes of the image
        img_name: optional name
        model_name, detector_backend, enforce_detection: DeepFace params
    Returns:
        List of embeddings (list of lists)
    """
    return get_deepface_embeddings_api(img_bytes, model_name=model_name, detector_backend=detector_backend, enforce_detection=enforce_detection)
def get_embeddings_from_path(img_path):
    img_path_str = str(img_path)
    img_bytes = None
    if img_path_str.startswith("gs://"):
        from google.cloud import storage
        try:
            bucket_name, blob_name = img_path_str.replace("gs://", "").split("/", 1)
            client = storage.Client()
            bucket = client.bucket(bucket_name)
            blob = bucket.blob(blob_name)
            img_bytes = blob.download_as_bytes()
        except Exception as e:
            print(f"Error reading image from GCS path {img_path_str}: {e}")
            return []
    else:
        try:
            with open(img_path_str, "rb") as f:
                img_bytes = f.read()
        except Exception as e:
            print(f"Failed to read image from {img_path_str}")
            return []
    # Use API for face detection
    if not has_human_face_api(img_bytes):
        return []
    # Use API for embeddings
    return get_deepface_embeddings(img_bytes, img_name=img_path_str)

def get_embeddings_from_url(url):
    try:
        resp = requests.get(url, timeout=10, headers=HEADERS, verify=False)
        img_bytes = resp.content
        if not has_human_face_api(img_bytes):
            return []
        return get_deepface_embeddings(img_bytes, img_name=url)
    except Exception:
        return []

def has_human_face_api(img_bytes, min_face_size=40):
    """
    Local face detection using OpenCV Haar Cascade for testing.
    Args:
        img_bytes: bytes of the image
        min_face_size: minimum face size to consider
    Returns:
        True if a face of sufficient size is detected, else False
    """
    faces = detect_faces_api(img_bytes, min_face_size=min_face_size)
    for face in faces:
        area = face.get('facial_area', {})
        w = area.get('w', 0)
        h = area.get('h', 0)
        if w >= min_face_size and h >= min_face_size:
            return True
    return False

def cosine_similarity(a, b):
    a = np.array(a)
    b = np.array(b)
    return float(np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b))) if np.linalg.norm(a) and np.linalg.norm(b) else 0.0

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
            if not blob.name.endswith("/"):
                contract_images.append(f"gs://{bucket_name}/{blob.name}")
    else:
        contract_images = sorted(Path(CONTRACT_IMAGES_DIR).glob("*"))

    if str(WEBAGENT_JSON_PATH).startswith("gs://"):
        from google.cloud import storage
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
        print(f"Web image: {web_url}, embeddings found: {len(encs)}")
        if encs:
            print(f"Sample web embedding: {encs[0][:5] if encs else 'None'}")
            web_embeddings.append((web_url, encs))

    results = []
    SIMILARITY_THRESHOLD = 0.2
    for img_path in contract_images:
        img_name = Path(img_path).name
        contract_embs = get_embeddings_from_path(img_path)
        print(f"Contract image: {img_name}, embeddings found: {len(contract_embs)}")
        if contract_embs:
            print(f"Sample contract embedding: {contract_embs[0][:5] if contract_embs else 'None'}")
        matches = []
        if contract_embs:
            for web_url, web_embs in web_embeddings:
                for ce in contract_embs:
                    for we in web_embs:
                        sim = cosine_similarity(ce, we)
                        print(f"Similarity between contract and web image: {sim}")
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