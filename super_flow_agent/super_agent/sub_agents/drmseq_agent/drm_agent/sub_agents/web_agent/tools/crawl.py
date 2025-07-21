
import undetected_chromedriver as uc
import requests
from bs4 import BeautifulSoup
import os
import json
import time
from urllib.parse import urljoin
import re
import warnings
from .config import JSON_OUTPUT_PATH, HEADERS, MAX_IMAGES
import urllib3

import numpy as np
import cv2

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)
warnings.filterwarnings("ignore", category=UserWarning, module="undetected_chromedriver")

    # ...existing code...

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

def has_human_face(image_bytes, min_face_size=40, max_retries=3):
    """
    Local face detection using OpenCV Haar Cascade (detect_faces_api).
    Args:
        image_bytes: bytes of the image
        min_face_size: minimum face size to consider
        max_retries: not used in local detection
    Returns:
        True if a face of sufficient size is detected, else False
    """
    faces = detect_faces_api(image_bytes, min_face_size=min_face_size)
    for face in faces:
        area = face.get('facial_area', {})
        w = area.get('w', 0)
        h = area.get('h', 0)
        print(f"[DEBUG] Detected face: w={w}, h={h}")
        if w >= min_face_size and h >= min_face_size:
            print(f"[DEBUG] Face passed size filter: w={w}, h={h}")
            return True
    print(f"[DEBUG] No faces passed size filter.")
    return False

def get_product_id(img_url):
    m = re.search(r'/is/image/[^/]+/(hbeu[0-9a-zA-Z]+)', img_url)
    if m:
        return m.group(1)
    return img_url

def get_images_with_faces_from_page(start_url):
    # face_cascade is not needed, API is used for face detection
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
    session = requests.Session()
    session.headers.update(HEADERS)
    results = []
    seen_products = set()

    # Step 1: Find all product page links on the main page
    product_links = set()
    for a in soup.find_all('a', href=True):
        href = a['href']
        # Hugo Boss product pages usually contain '/men-shirts/' and '/hbeu' or similar product code
        if '/hbeu' in href or '/men-shirts/' in href:
            full_url = urljoin(final_url, href)
            product_links.add(full_url)

    # Step 2: Visit each product page and extract main product images
    max_total_images = 10
    max_product_urls = 10
    for idx, product_url in enumerate(product_links):
        if idx >= max_product_urls:
            print(f"[DEBUG] Reached max product URL limit: {max_product_urls}")
            break
        if len(results) >= max_total_images:
            print(f"[DEBUG] Reached max total image URL limit: {max_total_images}")
            break
        print(f"[DEBUG] Visiting product page: {product_url}")
        try:
            resp = session.get(product_url, timeout=30, verify=False)
            if resp.status_code != 200:
                print(f"[DEBUG] Failed to load product page: {product_url}")
                continue
            prod_soup = BeautifulSoup(resp.text, 'html.parser')
            img_tags = prod_soup.find_all('img')
            found_for_product = False
            for img in img_tags:
                if len(results) >= max_total_images:
                    break
                src = img.get('src')
                if not src or src.strip() == '':
                    src = img.get('data-src')
                if not src or src.strip() == '':
                    src = img.get('data-original')
                if not src or src.strip() == '':
                    continue
                src = src.strip()
                if src.startswith('data:') or src.endswith('.svg') or '{{' in src:
                    continue
                img_url = urljoin(product_url, src)
                if not img_url.lower().startswith(('http://', 'https://')):
                    continue
                if 'wid=' not in img_url:
                    continue
                img_url = re.sub(r'wid=\d+', 'wid=500', img_url)
                product_id = get_product_id(img_url)
                if product_id in seen_products:
                    continue
                print(f"[DEBUG] Downloading product image: {img_url}")
                try:
                    img_resp = session.get(img_url, timeout=30, verify=False)
                    print(f"[DEBUG] Download status: {img_resp.status_code}, size: {len(img_resp.content) if img_resp.content else 0}")
                    if img_resp.status_code == 200 and img_resp.content and len(img_resp.content) > 2048:
                        if has_human_face(img_resp.content):
                            print(f"[DEBUG] Face detected in product image: {img_url}")
                            results.append({
                                "product_id": product_id,
                                "image_url": img_url,
                                "source_page": product_url
                            })
                            seen_products.add(product_id)
                            found_for_product = True
                            break  # Only one image per product_id
                        else:
                            print(f"[DEBUG] No face detected in product image: {img_url}")
                    else:
                        print(f"[DEBUG] Product image download failed or too small: {img_url}")
                except Exception as e:
                    print(f"Error downloading product image {img_url}: {e}")
                time.sleep(0.3)
            # Only one image per product_id, so break after found
            if found_for_product:
                continue
        except Exception as e:
            print(f"Error visiting product page {product_url}: {e}")

    return results

def save_json_output(data):
    if str(JSON_OUTPUT_PATH).startswith("gs://"):
        from google.cloud import storage
        import io

        json_buffer = io.StringIO()
        json.dump(data, json_buffer, indent=4, ensure_ascii=False)
        json_buffer.seek(0)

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

def web_face_crawler(url: str) -> list:
    """
    Crawls the given URL (str) for images containing human faces using DeepFace.

    Args:
        url (str): The URL of the page to crawl.

    Returns:
        list: List of dicts with product_id, image_url, and source_page for images with human faces.
    """
    face_cascade = None
    images = get_images_with_faces_from_page(url)
    save_json_output(images)
    print("web crawling completed")
    return images


