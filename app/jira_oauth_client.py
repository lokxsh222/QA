from __future__ import annotations

import html
import os
import re
from typing import Any
from urllib.parse import urlparse

import httpx
from fastapi import HTTPException, Request

ATLASSIAN_API = "https://api.atlassian.com"


def plain_text_to_adf_doc(plain: str) -> dict[str, Any]:
    """Build Atlassian Document Format (ADF) for a Jira comment from plain text (one paragraph per line)."""
    lines = plain.split("\n")
    paragraphs: list[dict[str, Any]] = []
    for line in lines:
        # Empty lines need non-empty content for valid ADF paragraphs.
        text = line if line else " "
        paragraphs.append({"type": "paragraph", "content": [{"type": "text", "text": text}]})
    return {"type": "doc", "version": 1, "content": paragraphs}


def extract_adf_text(node: object) -> str:
    """Convert Atlassian Document Format (ADF) to readable plain text with newlines and bullets."""
    if not isinstance(node, dict):
        return ""
    ntype = node.get("type")

    if ntype == "text":
        return str(node.get("text", ""))
    if ntype == "hardBreak":
        return "\n"

    children = node.get("content")
    if not isinstance(children, list):
        return ""

    if ntype == "doc":
        parts: list[str] = []
        for ch in children:
            block = _adf_block_trim(extract_adf_text(ch))
            if block:
                parts.append(block)
        return "\n\n".join(parts)

    if ntype == "paragraph":
        return "".join(extract_adf_text(ch) for ch in children)

    if ntype == "heading":
        t = "".join(extract_adf_text(ch) for ch in children).strip()
        return f"{t}\n" if t else ""

    if ntype == "rule":
        return "\n---\n"

    if ntype == "blockquote":
        inner = "".join(extract_adf_text(ch) for ch in children).strip()
        return f"{inner}\n" if inner else ""

    if ntype == "bulletList":
        rows: list[str] = []
        for ch in children:
            if isinstance(ch, dict) and ch.get("type") == "listItem":
                body = _adf_list_item_body(ch.get("content") or [])
                if not body.strip():
                    continue
                lines = body.split("\n")
                rows.append(f"• {lines[0].strip()}")
                for extra in lines[1:]:
                    ex = extra.strip()
                    if ex:
                        rows.append(ex)
        return "\n".join(rows)

    if ntype == "orderedList":
        rows: list[str] = []
        idx = 1
        for ch in children:
            if isinstance(ch, dict) and ch.get("type") == "listItem":
                body = _adf_list_item_body(ch.get("content") or [])
                if not body.strip():
                    continue
                lines = body.split("\n")
                rows.append(f"{idx}. {lines[0].strip()}")
                for extra in lines[1:]:
                    ex = extra.strip()
                    if ex:
                        rows.append(ex)
                idx += 1
        return "\n".join(rows)

    if ntype == "listItem":
        return _adf_list_item_body(children)

    if ntype in ("codeBlock", "mediaSingle", "mediaGroup", "panel", "extension", "table", "expand"):
        return ""

    return "".join(extract_adf_text(ch) for ch in children)


def _adf_block_trim(s: str) -> str:
    return (s or "").strip()


def _adf_list_item_body(children: list) -> str:
    parts: list[str] = []
    for ch in children:
        if not isinstance(ch, dict):
            continue
        ct = ch.get("type")
        if ct == "paragraph":
            t = "".join(extract_adf_text(x) for x in ch.get("content") or []).strip()
            if t:
                parts.append(t)
        elif ct == "bulletList":
            t = extract_adf_text(ch).strip()
            if t:
                nested = "\n".join(f"  {ln}" if ln.strip() else ln for ln in t.split("\n"))
                parts.append(nested.rstrip())
        elif ct == "orderedList":
            t = extract_adf_text(ch).strip()
            if t:
                nested = "\n".join(f"  {ln}" if ln.strip() else ln for ln in t.split("\n"))
                parts.append(nested.rstrip())
        else:
            t = extract_adf_text(ch).strip()
            if t:
                parts.append(t)
    return "\n".join(parts)


def access_token_from_request(request: Request) -> str | None:
    auth = request.headers.get("Authorization")
    if auth and auth.startswith("Bearer "):
        t = auth.removeprefix("Bearer ").strip()
        return t or None
    return None


async def fetch_accessible_resources(access_token: str) -> list[dict[str, Any]]:
    headers = {"Authorization": f"Bearer {access_token}", "Accept": "application/json"}
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.get(f"{ATLASSIAN_API}/oauth/token/accessible-resources", headers=headers)
    if resp.status_code == 401:
        raise HTTPException(status_code=401, detail="LOGIN_REQUIRED")
    resp.raise_for_status()
    raw = resp.json()
    if not isinstance(raw, list) or not raw:
        raise HTTPException(status_code=400, detail="No Jira resources accessible")
    return [r for r in raw if isinstance(r, dict)]


def pick_jira_cloud_resource(
    resources: list[dict[str, Any]],
    *,
    preferred_cloud_id: str | None = None,
    preferred_site_url: str | None = None,
) -> dict[str, Any] | None:
    """Pick Jira Cloud site: explicit cloudId/site wins, then JIRA_BASE_URL hint, then first resource."""
    if not resources:
        return None

    if preferred_cloud_id and preferred_cloud_id.strip():
        wanted_id = preferred_cloud_id.strip()
        by_id = next((r for r in resources if str(r.get("id") or "") == wanted_id), None)
        if by_id:
            return by_id

    if preferred_site_url and preferred_site_url.strip():
        wanted = preferred_site_url.strip().rstrip("/").lower()
        exact = next(
            (r for r in resources if str(r.get("url") or "").rstrip("/").lower() == wanted),
            None,
        )
        if exact:
            return exact
        try:
            wanted_host = urlparse(wanted if "://" in wanted else f"https://{wanted}").hostname
            if wanted_host:
                wanted_host = wanted_host.lower()

                def _host(url: str) -> str:
                    try:
                        return urlparse(url).hostname or ""
                    except Exception:
                        return ""

                by_host = next(
                    (r for r in resources if _host(str(r.get("url") or "")).lower() == wanted_host),
                    None,
                )
                if by_host:
                    return by_host
        except Exception:
            pass

    configured = (os.environ.get("JIRA_BASE_URL") or "").strip().rstrip("/").lower()
    if configured:
        exact = next(
            (r for r in resources if str(r.get("url") or "").rstrip("/").lower() == configured),
            None,
        )
        if exact:
            return exact

    return resources[0]


def cloud_prefs_from_request(request: Request) -> tuple[str | None, str | None]:
    cloud_id = (request.headers.get("X-Jira-Cloud-Id") or request.query_params.get("cloud_id") or "").strip() or None
    site_url = (request.headers.get("X-Jira-Site-Url") or "").strip() or None
    return cloud_id, site_url


async def get_cloud_context(
    access_token: str,
    *,
    preferred_cloud_id: str | None = None,
    preferred_site_url: str | None = None,
) -> dict[str, str]:
    resources = await fetch_accessible_resources(access_token)
    picked = pick_jira_cloud_resource(
        resources,
        preferred_cloud_id=preferred_cloud_id,
        preferred_site_url=preferred_site_url,
    )
    if not picked:
        raise HTTPException(status_code=400, detail="No Jira resources accessible")
    site = picked.get("url")
    site_url = str(site).rstrip("/") if site else ""
    return {"cloud_id": str(picked.get("id") or ""), "site_url": site_url}


async def get_cloud_id(
    access_token: str,
    *,
    preferred_cloud_id: str | None = None,
    preferred_site_url: str | None = None,
) -> str:
    ctx = await get_cloud_context(
        access_token,
        preferred_cloud_id=preferred_cloud_id,
        preferred_site_url=preferred_site_url,
    )
    return ctx["cloud_id"]


async def get_cloud_id_for_request(request: Request) -> str:
    token = access_token_from_request(request)
    if not token:
        raise HTTPException(status_code=401, detail="LOGIN_REQUIRED")
    cloud_id, site_url = cloud_prefs_from_request(request)
    return await get_cloud_id(token, preferred_cloud_id=cloud_id, preferred_site_url=site_url)


def cloud_rest_base(cloud_id: str) -> str:
    return f"{ATLASSIAN_API}/ex/jira/{cloud_id}/rest/api/3"


def cloud_agile_rest_base(cloud_id: str) -> str:
    """Jira Software Agile REST (boards, sprints)."""
    return f"{ATLASSIAN_API}/ex/jira/{cloud_id}/rest/agile/1.0"


async def cloud_agile_get_json(
    access_token: str, cloud_id: str, path: str, params: dict[str, Any] | None = None
) -> Any:
    url = f"{cloud_agile_rest_base(cloud_id)}{path}"
    headers = {"Authorization": f"Bearer {access_token}", "Accept": "application/json"}
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.get(url, headers=headers, params=params or {})
    if resp.status_code == 401:
        raise HTTPException(status_code=401, detail="LOGIN_REQUIRED")
    if resp.status_code == 404:
        raise HTTPException(status_code=404, detail="Jira resource not found")
    resp.raise_for_status()
    return resp.json()


async def cloud_get_json(access_token: str, cloud_id: str, path: str, params: dict[str, Any] | None = None) -> Any:
    url = f"{cloud_rest_base(cloud_id)}{path}"
    headers = {"Authorization": f"Bearer {access_token}", "Accept": "application/json"}
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.get(url, headers=headers, params=params or {})
    if resp.status_code == 401:
        raise HTTPException(status_code=401, detail="LOGIN_REQUIRED")
    if resp.status_code == 404:
        raise HTTPException(status_code=404, detail="Jira resource not found")
    resp.raise_for_status()
    return resp.json()


async def cloud_post_json(
    access_token: str, cloud_id: str, path: str, json_body: dict[str, Any], timeout: float = 30.0
) -> Any:
    url = f"{cloud_rest_base(cloud_id)}{path}"
    headers = {
        "Authorization": f"Bearer {access_token}",
        "Accept": "application/json",
        "Content-Type": "application/json",
    }
    async with httpx.AsyncClient(timeout=timeout) as client:
        resp = await client.post(url, headers=headers, json=json_body)
    if resp.status_code == 401:
        raise HTTPException(status_code=401, detail="LOGIN_REQUIRED")
    resp.raise_for_status()
    return resp.json()


def rendered_description_fallback(data: dict[str, Any], fields: dict[str, Any]) -> str | None:
    desc = fields.get("description")
    if isinstance(desc, dict):
        t = extract_adf_text(desc)
        if t:
            return t
    elif desc is not None and str(desc).strip():
        return str(desc)
    rendered = (data.get("renderedFields") or {}).get("description")
    if isinstance(rendered, str):
        cleaned = re.sub(r"<[^>]+>", " ", rendered)
        return html.unescape(re.sub(r"\s+", " ", cleaned)).strip()
    return None


def _epic_from_parent(fields: dict[str, Any]) -> tuple[str | None, str | None]:
    """Team-managed / hierarchy: parent issue is sometimes the Epic."""
    parent = fields.get("parent")
    if not isinstance(parent, dict):
        return None, None
    pfields = parent.get("fields") or {}
    if not isinstance(pfields, dict):
        return None, None
    it = (pfields.get("issuetype") or {}).get("name") if isinstance(pfields.get("issuetype"), dict) else None
    if not isinstance(it, str) or it.lower() != "epic":
        return None, None
    key = parent.get("key")
    if not key:
        return None, None
    name = pfields.get("summary")
    return str(key), str(name) if name is not None else None


def _epic_link_custom_field(fields: dict[str, Any]) -> tuple[str | None, str | None]:
    """Classic Jira: Epic Link is often a custom field (id varies by Cloud site)."""
    for cf in ("customfield_10014", "customfield_10011", "customfield_10008"):
        raw = fields.get(cf)
        if isinstance(raw, str) and re.match(r"^[A-Z][A-Z0-9]*-\d+$", raw.strip()):
            return raw.strip(), None
        if isinstance(raw, dict):
            k = raw.get("key")
            if k:
                pf = raw.get("fields") or {}
                nm = pf.get("summary") if isinstance(pf, dict) else None
                return str(k), str(nm) if nm is not None else None
    return None, None


def issue_payload_to_qa_dict(data: dict[str, Any], *, jira_base_url: str | None) -> dict[str, Any]:
    """Normalize Jira issue JSON into the dict shape expected by qa_assembler."""
    issue_key = data.get("key", "")
    fields = data.get("fields", {}) or {}

    def extract_text(node: object) -> str:
        return extract_adf_text(node)

    comments: list[dict[str, str]] = []
    for c in fields.get("comment", {}).get("comments", []):
        body = c.get("body", "")
        if isinstance(body, dict):
            body = extract_text(body)
        elif body is not None:
            body = str(body)
        comments.append(
            {
                "author": c.get("author", {}).get("displayName", ""),
                "body": body,
                "created": c.get("created", ""),
            }
        )

    attachments = [
        {
            "filename": a.get("filename", ""),
            "url": a.get("content", ""),
            "author": a.get("author", {}).get("displayName", ""),
            "created": a.get("created", ""),
        }
        for a in fields.get("attachment", [])
    ]

    desc: str | None = rendered_description_fallback(data, fields)

    internal_id = data.get("id")
    jira_internal_id = str(internal_id).strip() if internal_id is not None and str(internal_id).strip() else None

    epic_id, epic_name = _epic_from_parent(fields)
    if not epic_id:
        e2, n2 = _epic_link_custom_field(fields)
        epic_id, epic_name = e2, n2 or epic_name

    created = fields.get("created")
    updated = fields.get("updated")

    return {
        "key": issue_key,
        "summary": fields.get("summary"),
        "description": desc,
        "jira_base_url": jira_base_url,
        "status": fields.get("status", {}).get("name") if isinstance(fields.get("status"), dict) else None,
        "assignee": fields.get("assignee", {}).get("displayName") if fields.get("assignee") else None,
        "reporter": fields.get("reporter", {}).get("displayName") if fields.get("reporter") else None,
        "created": created,
        "updated": updated,
        "labels": fields.get("labels", []),
        "comments": comments,
        "attachments": attachments,
        "jira_internal_id": jira_internal_id,
        "epic_id": epic_id,
        "epic_name": epic_name,
        "created_at": created,
        "updated_at": updated,
    }
