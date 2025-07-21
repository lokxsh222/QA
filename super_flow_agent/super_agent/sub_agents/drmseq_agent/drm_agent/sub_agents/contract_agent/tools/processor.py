import os
import re
import json
from PIL import Image
from .paths import INPUT_CONTRACT_DIR, OUTPUT_DIR, IMAGE_OUTPUT_DIR, METADATA_JSON, get_image_output_path
import io

def extract_pdf_texts() -> dict:
    """
    Extracts text from all PDF files in sample_contracts.
    Returns a dictionary {filename: text}
    """
    result = {}
    if str(INPUT_CONTRACT_DIR).startswith("gs://"):
        from google.cloud import storage
        import fitz
        client = storage.Client()
        bucket_name = INPUT_CONTRACT_DIR.split("/")[2]
        prefix = INPUT_CONTRACT_DIR.split("/", 3)[3]
        print("***********:",prefix)
        bucket = client.bucket(bucket_name)
        #blobs = bucket.list_blobs(prefix=prefix)
        blobs = list(bucket.list_blobs(prefix=prefix))
        #        print(f" Blobs found: {len(list(blobs))}")
        for blob in blobs:
            if blob.name.endswith(".pdf"):
                try:
                    print(f" Reading text from: {blob.name}")
                    with blob.open("rb") as f:
                        doc = fitz.open(stream=f.read(), filetype="pdf")
                        text = ""
                        for page in doc:
                            text += page.get_text()
                        result[blob.name] = text
                        doc.close()
                except Exception as e:
                    print(f" Error extracting text from {blob.name}: {e}")
    else:
        for file in INPUT_CONTRACT_DIR.glob("*.pdf"):
            try:
                print(f" Reading text from: {file.name}")
                doc = fitz.open(file)
                text = ""
                for page in doc:
                    text += page.get_text()
                result[file.name] = text
                doc.close()
            except Exception as e:
                print(f" Error extracting text from {file.name}: {e}")
    return result

def extract_pdf_images():
    """
    Extracts images from all PDFs in sample_contracts and saves them in IMAGE_OUTPUT_DIR.
    """
    if str(INPUT_CONTRACT_DIR).startswith("gs://"):
        from google.cloud import storage
        import fitz
        client = storage.Client()
        bucket_name = INPUT_CONTRACT_DIR.split("/")[2]
        prefix = INPUT_CONTRACT_DIR.split("/", 3)[3]
        bucket = client.bucket(bucket_name)
        #blobs = bucket.list_blobs(prefix=prefix)
        blobs = list(bucket.list_blobs(prefix=prefix))
        for blob in blobs:
            if blob.name.endswith(".pdf"):
                try:
                    print(f" Extracting images from: {blob.name}")
                    with blob.open("rb") as f:
                        doc = fitz.open(stream=f.read(), filetype="pdf")
                        for page_index in range(len(doc)):
                            for img_index, img in enumerate(doc.get_page_images(page_index)):
                                xref = img[0]
                                base_image = doc.extract_image(xref)
                                image_bytes = base_image["image"]
                                image_ext = base_image["ext"]
                                image_filename = f"{blob.name.replace('/', '_')}_page{page_index+1}_img{img_index+1}.{image_ext}"
                                image_path = get_image_output_path(image_filename)
                                # For GCS, image_path will be a string, so you need to upload to GCS, not write locally
                                bucket_name = image_path.split("/")[2]
                                blob_name = "/".join(image_path.split("/")[3:])
                                img_bucket = client.bucket(bucket_name)
                                img_blob = img_bucket.blob(blob_name)
                                if image_bytes:
                                    img_blob.upload_from_string(image_bytes)    
                        doc.close()
                except Exception as e:
                    print(f" Error extracting images from {blob.name}: {e}")
    else:
        for file in INPUT_CONTRACT_DIR.glob("*.pdf"):
            try:
                print(f" Extracting images from: {file.name}")
                doc = fitz.open(file)
                for page_index in range(len(doc)):
                    for img_index, img in enumerate(doc.get_page_images(page_index)):
                        xref = img[0]
                        base_image = doc.extract_image(xref)
                        image_bytes = base_image["image"]
                        image_ext = base_image["ext"]
                        image_filename = f"{file.stem}_page{page_index+1}_img{img_index+1}.{image_ext}"
                        image_path = get_image_output_path(image_filename)
                        with open(image_path, "wb") as img_file:
                            img_file.write(image_bytes)
                doc.close()
            except Exception as e:
                print(f" Error extracting images from {file.name}: {e}")

def parse_contract_text(text):
    if isinstance(text, dict):
        text = text.get('content', '')
    clean_text = re.sub(r'\s+', ' ', text).strip()
    def extract(pattern):
        match = re.search(pattern, clean_text)
        return match.group(1).strip() if match else ""
    return {
        "contract_id": extract(r"Contract ID:\s*([A-Za-z0-9\- ]+)"),
        "client_name": extract(r"Client Name:\s*([A-Za-z0-9 .\-]+)"),
        "model_name": extract(r"Model Name:\s*([A-Za-z0-9 .\-]+)"),
        "model_image": extract(r"Model Image:\s*([A-Za-z0-9_.\-]*)"),
        "image_id": extract(r"Image ID:\s*([A-Za-z0-9\- ]+)"),
        "campaign": extract(r"Campaign:\s*([A-Za-z0-9 .\-\/]+)"),
        "contract_start_date": extract(r"Contract Start Date:\s*([A-Za-z0-9 ,]+)"),
        "contract_expiry_date": extract(r"Contract Expiry Date:\s*([A-Za-z0-9 ,]+)"),
        # Add more fields as needed...
    }

def save_texts_to_json(texts: dict):
    """
    Parses and saves extracted texts to metadata.json as structured JSON.
    """
    structured = {}
    for filename, text in texts.items():
        structured[filename] = parse_contract_text(text)
    if str(OUTPUT_DIR).startswith("gs://"):
        from google.cloud import storage
        import io
        json_buffer = io.StringIO()
        json.dump(structured, json_buffer, indent=4, ensure_ascii=False)
        json_buffer.seek(0)
        gcs_path = str(METADATA_JSON)
        bucket_name = gcs_path.split("/")[2]
        blob_name = "/".join(gcs_path.split("/")[3:])
        client = storage.Client()
        bucket = client.bucket(bucket_name)
        blob = bucket.blob(blob_name)
        if json_buffer.getvalue():
            blob.upload_from_string(json_buffer.getvalue(), content_type="application/json")
            print(f" JSON saved to GCS: {gcs_path}")
        else:
            print("No content to upload to GCS.")
    else:
        with METADATA_JSON.open("w", encoding="utf-8") as f:
            json.dump(structured, f, indent=4, ensure_ascii=False)
        print(f" JSON saved: {METADATA_JSON}")

