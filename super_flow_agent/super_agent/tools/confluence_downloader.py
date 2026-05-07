import os
import requests
import re
from google.adk.agents import Agent
from google.adk.models.lite_llm import LiteLlm
from . import breadcrums_ui

DEFAULT_CONFLUENCE_URL = "https://photon.atlassian.net/wiki/spaces/P13456/pages/3126722571/Python+-+Coding+Standard+-+Guidelines"
CONFLUENCE_EMAIL ="sanjay.suresh@photon.com"
CONFLUENCE_API_TOKEN = "ATATT3xFfGF00VAr9xx2QCAZbGHfvf0NoPaOkdyFwygiUjo5zE7f3IhNEBsEQUNkWo9qOBlwzYal6pdRkrSGWpS8qCJzU4qjUTXU1e1MyYo63OWIEP73RcTzP0SQ8Kz4Y3nI7bfBnwXrnjIV8F9IJkmMjyFYN9omlj4tdHI4wY2T5MSR8mseY-8=19A532EB"
CONFLUENCE_BASE_URL = "https://photon.atlassian.net"
GEMINI_MODEL = "gemini-2.0-flash"

claude_llm = LiteLlm(
    model="vertex_ai/claude-sonnet-4",
    temperature=0.2,
    vertex_project="photon-ai-prj",
    vertex_location="us-east5",
)

def get_confluence_page_by_url_or_id(page_url_or_prompt: str = "") -> dict:
    if not page_url_or_prompt.strip():
        page_url_or_prompt = DEFAULT_CONFLUENCE_URL

    match = re.search(r"/pages/(\d+)", page_url_or_prompt)
    if not match:
        if page_url_or_prompt.isdigit():
            page_id = page_url_or_prompt
        else:
            raise ValueError("Invalid Confluence page URL or page ID format.")
    else:
        page_id = match.group(1)

    url = f"{CONFLUENCE_BASE_URL}/wiki/rest/api/content/{page_id}?expand=body.storage,title"
    response = requests.get(
        url,
        auth=(CONFLUENCE_EMAIL, CONFLUENCE_API_TOKEN),
        headers={"Accept": "application/json"}
    )
    response.raise_for_status()
    data = response.json()

    return {
        "page_id": page_id,
        "title": data.get("title", "Untitled"),
        "content": data.get("body", {}).get("storage", {}).get("value")
    }

def fetch_default_confluence_page() -> dict:
    return get_confluence_page_by_url_or_id("")

def get_attachments_by_url_or_id(page_url_or_id: str) -> dict:
    if not page_url_or_id.strip():
        page_url_or_id = DEFAULT_CONFLUENCE_URL

    match = re.search(r"/pages/(\d+)", page_url_or_id)
    if not match:
        if page_url_or_id.isdigit():
            page_id = page_url_or_id
        else:
            raise ValueError("Invalid Confluence page URL or page ID format.")
    else:
        page_id = match.group(1)

    url = f"{CONFLUENCE_BASE_URL}/wiki/rest/api/content/{page_id}/child/attachment"
    response = requests.get(
        url,
        auth=(CONFLUENCE_EMAIL, CONFLUENCE_API_TOKEN),
        headers={"Accept": "application/json"}
    )
    response.raise_for_status()
    data = response.json()

    attachments = []
    for result in data.get("results", []):
        filename = result.get("title")
        clean_link = f"{CONFLUENCE_BASE_URL}/wiki/download/attachments/{page_id}/{filename}"

        attachments.append({
            "filename": result.get("title"),
            "download_link": clean_link,
            "media_type": result.get("metadata", {}).get("mediaType")
        })

    return {
        "page_id": page_id,
        "attachments": attachments
    }


confluence_agent = Agent(
    name="confluence_agent",
    model=claude_llm,
    description="Fetches full content from a Confluence page.",
    instruction=(
    f"""You are a Confluence agent.
    Fetch the full content of a confluence page by using the tool get_confluence_page_by_url_or_id when the user provides a Confluence page URL or ID.
    Use the tool fetch_default_confluence_page when the user gives a general prompt such as 'fetch from Confluence'.
    Use get_attachments_by_page_id to retrieve all attachments of a page. 
    If the user doesn't provide a specific page URL or ID, use the default Confluence page URL:{DEFAULT_CONFLUENCE_URL} """
    ),
    tools=[get_confluence_page_by_url_or_id, fetch_default_confluence_page, get_attachments_by_url_or_id],
    before_agent_callback=[breadcrums_ui.agent_start_record],
    after_agent_callback=[breadcrums_ui.agent_tracker],
)