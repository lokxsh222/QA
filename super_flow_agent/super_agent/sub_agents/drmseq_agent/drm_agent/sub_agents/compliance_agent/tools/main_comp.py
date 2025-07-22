import json
import pandas as pd
from pathlib import Path
from datetime import datetime, timedelta
from .paths import (
    CONTRACT_METADATA_CSV_PATH,
    IMAGE_MATCH_RESULTS_JSON_PATH,
    COMPLIANCE_REPORT_CSV_PATH,
)

def get_risk_status(expiry_date_str):
    try:
        expiry_date = pd.to_datetime(expiry_date_str, errors='coerce')
        if pd.isnull(expiry_date):
            return "high risk"
        today = pd.Timestamp.today().normalize()
        if expiry_date < today:
            return "high risk"
        elif today <= expiry_date <= today + pd.Timedelta(days=7):
            return "medium risk"
        else:
            return "low risk"
    except Exception:
        return "high risk"

def compliance_report_agent():
    import io
    def standardize_date(date_str):
        try:
            dt = pd.to_datetime(date_str, errors='coerce')
            if pd.isnull(dt):
                return ""
            return dt.strftime("%Y-%m-%d")
        except Exception:
            return ""

    if str(CONTRACT_METADATA_CSV_PATH).startswith("gs://"):
        from google.cloud import storage

        gcs_path = str(CONTRACT_METADATA_CSV_PATH)
        bucket_name = gcs_path.split("/")[2]
        blob_name = "/".join(gcs_path.split("/")[3:])
        client = storage.Client()
        bucket = client.bucket(bucket_name)
        blob = bucket.blob(blob_name)
        contract_data = json.load(io.StringIO(blob.download_as_text()))

        gcs_path2 = str(IMAGE_MATCH_RESULTS_JSON_PATH)
        bucket_name2 = gcs_path2.split("/")[2]
        blob_name2 = "/".join(gcs_path2.split("/")[3:])
        bucket2 = client.bucket(bucket_name2)
        blob2 = bucket2.blob(blob_name2)
        match_results = json.load(io.StringIO(blob2.download_as_text()))
    else:
        with open(CONTRACT_METADATA_CSV_PATH, "r", encoding="utf-8") as f:
            contract_data = json.load(f)
        with open(IMAGE_MATCH_RESULTS_JSON_PATH, "r", encoding="utf-8") as f:
            match_results = json.load(f)

    rows = []
    match_map = {row["image_name"]: row["matching_urls"] for row in match_results}

    for file, fields in contract_data.items():
        row = dict(fields)
        base = Path(file).stem
        urls = match_map.get(base, [])
        row["filename"] = file
        row["matched_urls"] = ",".join(urls) if urls else "N/A"
        expiry = row.get("contract_expiry_date", None)
        row["contract_expiry_date"] = standardize_date(expiry)
        row["risk"] = get_risk_status(expiry)
        rows.append(row)
        
    columns = (
        ["filename"]
        + [k for k in rows[0].keys() if k not in ("filename", "matched_urls", "risk")]
        + ["matched_urls", "risk"]
    )

    df = pd.DataFrame(rows, columns=columns)

    if str(COMPLIANCE_REPORT_CSV_PATH).startswith("gs://"):
        from google.cloud import storage
        import io

        csv_buffer = io.StringIO()
        df.to_csv(csv_buffer, index=False)
        csv_buffer.seek(0)

        gcs_path = str(COMPLIANCE_REPORT_CSV_PATH)
        bucket_name = gcs_path.split("/")[2]
        blob_name = "/".join(gcs_path.split("/")[3:])

        client = storage.Client()
        bucket = client.bucket(bucket_name)
        blob = bucket.blob(blob_name)
        blob.upload_from_string(csv_buffer.getvalue(), content_type="text/csv")
        print("compliance report generated and saved to GCS")
        return gcs_path
    else:
        df.to_csv(COMPLIANCE_REPORT_CSV_PATH, index=False)
        print("compliance report generated")
        return str(COMPLIANCE_REPORT_CSV_PATH)