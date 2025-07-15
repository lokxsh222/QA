import undetected_chromedriver as uc
import requests
from bs4 import BeautifulSoup
import numpy as np
import cv2
import json
from pathlib import Path
import time
from urllib.parse import urljoin
import re
import warnings
from .config import JSON_OUTPUT_PATH, HEADERS, MAX_IMAGES

from google.adk import Agent
import urllib3

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)
warnings.filterwarnings("ignore", category=UserWarning, module="undetected_chromedriver")

FIXED_URL = "https://www.hugoboss.com/men-shirts/"

def _init_face_detector():
    try:
        face_cascade = cv2.CascadeClassifier(cv2.data.haarcascades + 'haarcascade_frontalface_default.xml')
        if face_cascade.empty():
            raise IOError("Failed to load Haar cascade.")
        return face_cascade
    except Exception:
        return None

def has_human_face(image_bytes, face_cascade, min_face_size=80):
    try:
        img_array = np.frombuffer(image_bytes, np.uint8)
        img_cv = cv2.imdecode(img_array, cv2.IMREAD_COLOR)
        if img_cv is None:
            return False
        gray = cv2.cvtColor(img_cv, cv2.COLOR_BGR2GRAY)
        faces = face_cascade.detectMultiScale(gray, 1.1, 4)
        for (x, y, w, h) in faces:
            if w >= min_face_size and h >= min_face_size:
                return True
        return False
    except Exception:
        return False

def get_product_id(img_url):
    m = re.search(r'/is/image/[^/]+/(hbeu[0-9a-zA-Z]+)', img_url)
    if m:
        return m.group(1)
    return img_url

def get_images_with_faces_from_page(start_url, face_cascade):
    options = uc.ChromeOptions()
    options.headless = True
    options.add_argument("--no-sandbox")
    options.add_argument("--disable-dev-shm-usage")

    with uc.Chrome(options=options) as driver:
        driver.get(start_url)
        time.sleep(5)
        page_html = driver.page_source
        final_url = driver.current_url

    soup = BeautifulSoup(page_html, 'html.parser')
    img_tags = soup.find_all('img')

    session = requests.Session()
    session.headers.update(HEADERS)

    results = []
    seen_products = set()

    for img in img_tags:
        if len(results) >= MAX_IMAGES:
            break

        src = img.get('src') or img.get('data-src')
        if not src or "{{" in src or src.endswith(".svg"):
            continue

        img_url = urljoin(final_url, src)
        product_id = get_product_id(img_url)
        if product_id in seen_products:
            continue

        try:
            resp = session.get(img_url, timeout=10, verify=False)
            if resp.status_code == 200 and resp.content and len(resp.content) > 2048:
                if has_human_face(resp.content, face_cascade):
                    results.append({
                        "product_id": product_id,
                        "image_url": img_url,
                        "source_page": final_url
                    })
                    seen_products.add(product_id)
        except Exception:
            pass

        time.sleep(0.3)

    return results

def save_json_output(data):
    if str(JSON_OUTPUT_PATH).startswith("gs://"):
        from google.cloud import storage
        import io

        # Prepare JSON in memory
        json_buffer = io.StringIO()
        json.dump(data, json_buffer, indent=4, ensure_ascii=False)
        json_buffer.seek(0)

        # Parse bucket and blob name from GCS path
        gcs_path = str(JSON_OUTPUT_PATH)
        bucket_name = gcs_path.split("/")[2]
        blob_name = "/".join(gcs_path.split("/")[3:])

        client = storage.Client()
        bucket = client.bucket(bucket_name)
        blob = bucket.blob(blob_name)
        blob.upload_from_string(json_buffer.getvalue(), content_type="application/json")
        print(f" JSON saved to GCS: {gcs_path}")
    else:
        #JSON_OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
        with open(JSON_OUTPUT_PATH, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=4, ensure_ascii=False)

def web_face_crawler():
    face_cascade = _init_face_detector()
    images = get_images_with_faces_from_page(FIXED_URL, face_cascade)
    save_json_output(images)
    print("web crawling completed")
    return images

