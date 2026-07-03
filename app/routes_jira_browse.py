from __future__ import annotations

import asyncio
import html
import logging
import os
import re
from typing import Any

import httpx
from fastapi import APIRouter, HTTPException, Request

from app.config import get_settings
from app.jira_oauth_client import (
    access_token_from_request,
    cloud_agile_get_json,
    cloud_get_json,
    cloud_post_json,
    cloud_prefs_from_request,
    cloud_rest_base,
    extract_adf_text,
    fetch_accessible_resources,
    get_cloud_id_for_request,
    pick_jira_cloud_resource,
    plain_text_to_adf_doc,
    rendered_description_fallback,
)
from app.schemas_jira_browse import (
    JiraActiveSprint,
    JiraActiveSprintsResponse,
    JiraAddCommentRequest,
    JiraAddCommentResponse,
    JiraEpic,
    JiraEpicsResponse,
    JiraIssueDetailResponse,
    JiraLinkedBugRow,
    JiraLinkedBugsRequest,
    JiraLinkedBugsResponse,
    JiraProject,
    JiraProjectIssueCounts,
    JiraProjectsResponse,
    JiraStatusesResponse,
    JiraStatus,
    JiraStoriesRequest,
    JiraStoriesResponse,
    JiraStory,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/jira", tags=["jira-browse"])


def _jira_auth_tuple() -> tuple[str, str, str] | None:
    s = get_settings()
    base = os.environ.get("JIRA_BASE_URL", s.JIRA_BASE_URL)
    email = os.environ.get("JIRA_EMAIL", s.JIRA_EMAIL)
    token = os.environ.get("JIRA_API_TOKEN", s.JIRA_API_TOKEN)
    if not (base and email and token):
        return None
    return (base.rstrip("/"), email.strip(), token.strip())


JIRA_NOT_CONFIGURED_DETAIL = (
    "Jira is not configured. Set JIRA_BASE_URL, JIRA_EMAIL, and JIRA_API_TOKEN in the BFF environment, "
    "or sign in with Jira OAuth and pass Authorization: Bearer."
)


def _projects_from_values(data: dict[str, Any]) -> list[JiraProject]:
    projects: list[JiraProject] = []
    for p in data.get("values", []):
        av = p.get("avatarUrls", {})
        avatar_url = av.get("48x48") or av.get("24x24")
        lead = p.get("lead")
        lead_display: str | None = None
        if isinstance(lead, dict):
            lead_display = str(lead.get("displayName") or "").strip() or None
        projects.append(
            JiraProject(
                id=str(p.get("id", "")),
                key=str(p.get("key", "")),
                name=str(p.get("name", "")),
                avatar_url=avatar_url,
                archived=bool(p.get("archived")),
                project_type_key=str(p.get("projectTypeKey") or "").strip() or None,
                lead_display_name=lead_display,
            )
        )
    return projects


def _statuses_from_project_statuses_payload(data: list[Any]) -> list[JiraStatus]:
    seen: set[str] = set()
    statuses: list[JiraStatus] = []
    for issue_type in data:
        for s in issue_type.get("statuses", []):
            sid = s.get("id", "")
            if sid not in seen:
                seen.add(sid)
                statuses.append(
                    JiraStatus(
                        id=sid,
                        name=s.get("name", ""),
                        category=s.get("statusCategory", {}).get("name"),
                    )
                )
    statuses.sort(key=lambda x: x.name)
    return statuses


def _boards_ordered_scrum_first(values: list[dict[str, Any]]) -> list[dict[str, Any]]:
    scrum = [b for b in values if str(b.get("type", "")).lower() == "scrum"]
    other = [b for b in values if str(b.get("type", "")).lower() != "scrum"]
    return scrum + other


def _active_sprints_from_board_payload(data: dict[str, Any], board_id: int) -> list[JiraActiveSprint]:
    rows: list[JiraActiveSprint] = []
    for s in data.get("values", []):
        sid = s.get("id")
        if sid is None:
            continue
        rows.append(
            JiraActiveSprint(
                id=int(sid),
                name=str(s.get("name") or ""),
                state=str(s.get("state")) if s.get("state") is not None else None,
                board_id=board_id,
            )
        )
    return rows


def _epics_from_search(data: dict[str, Any]) -> list[JiraEpic]:
    epics: list[JiraEpic] = []
    for issue in data.get("issues", []):
        fields = issue.get("fields", {})
        epics.append(
            JiraEpic(
                id=issue.get("id", ""),
                key=issue.get("key", ""),
                summary=fields.get("summary", ""),
            )
        )
    return epics


def _jql_total_from_search_payload(data: Any) -> int:
    """Parse match count from legacy `/search` or enhanced `/search/jql` when present."""
    if not isinstance(data, dict):
        return 0
    for key in ("total", "totalIssueCount"):
        t = data.get(key)
        if isinstance(t, bool):
            continue
        if isinstance(t, int):
            return max(0, t)
        if isinstance(t, float) and t.is_integer():
            return max(0, int(t))
    return 0


def _approximate_count_from_payload(data: Any) -> int | None:
    """POST `/search/approximate-count` returns `{ \"count\": number }`."""
    if not isinstance(data, dict):
        return None
    c = data.get("count")
    if isinstance(c, bool):
        return None
    if isinstance(c, int):
        return max(0, c)
    if isinstance(c, float) and c.is_integer():
        return max(0, int(c))
    return None


async def _jql_approximate_count_oauth(token: str, cloud_id: str, jql: str) -> int | None:
    url = f"{cloud_rest_base(cloud_id)}/search/approximate-count"
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/json",
        "Content-Type": "application/json",
    }
    async with httpx.AsyncClient(timeout=25.0) as client:
        resp = await client.post(url, headers=headers, json={"jql": jql})
    if resp.status_code == 401:
        raise HTTPException(status_code=401, detail="LOGIN_REQUIRED")
    if resp.status_code != 200:
        return None
    try:
        return _approximate_count_from_payload(resp.json())
    except Exception:
        return None


async def _jql_total_oauth(token: str, cloud_id: str, jql: str) -> int:
    approx = await _jql_approximate_count_oauth(token, cloud_id, jql)
    if approx is not None:
        return approx
    payload: dict[str, Any] = {"jql": jql, "maxResults": 0, "fields": ["id"]}
    try:
        data = await cloud_post_json(token, cloud_id, "/search/jql", payload)
        return _jql_total_from_search_payload(data)
    except HTTPException:
        raise
    except Exception:
        payload["maxResults"] = 1
        data = await cloud_post_json(token, cloud_id, "/search/jql", payload)
        return _jql_total_from_search_payload(data)


async def _jql_total_pat(base_url: str, email: str, api_token: str, jql: str) -> int:
    headers = {"Accept": "application/json", "Content-Type": "application/json"}
    ac_url = f"{base_url}/rest/api/3/search/approximate-count"
    async with httpx.AsyncClient(timeout=25.0) as client:
        ac_resp = await client.post(ac_url, auth=(email, api_token), headers=headers, json={"jql": jql})
        if ac_resp.status_code == 200:
            n = _approximate_count_from_payload(ac_resp.json())
            if n is not None:
                return n
    url = f"{base_url}/rest/api/3/search/jql"
    payload: dict[str, Any] = {"jql": jql, "maxResults": 0, "fields": ["id"]}
    async with httpx.AsyncClient(timeout=25.0) as client:
        resp = await client.post(url, auth=(email, api_token), headers=headers, json=payload)
        if resp.status_code == 400:
            payload["maxResults"] = 1
            resp = await client.post(url, auth=(email, api_token), headers=headers, json=payload)
        if resp.status_code == 401:
            raise HTTPException(status_code=401, detail="Jira authentication failed.")
        resp.raise_for_status()
        data = resp.json()
    return _jql_total_from_search_payload(data)


# Jira Cloud field ids vary by project template. Try several common "Acceptance criteria" fields.
# customfield_10749: seen in PHTN / Atlassian issue UI (issue.views.issue-base.common.customfield_10749.label).
_JIRA_AC_CUSTOM_FIELD_IDS: tuple[str, ...] = (
    "customfield_10749",
    "customfield_10046",
    "customfield_10047",
    "customfield_10048",
    "customfield_10016",
    "customfield_10097",
    "customfield_10031",
    "customfield_10026",
)

_JIRA_STORY_SEARCH_FIELDS: list[str] = [
    "summary",
    "description",
    "parent",
    "customfield_10014",
    "status",
    "priority",
    "labels",
    "assignee",
    "reporter",
    "created",
    "updated",
    "issuetype",
    *list(dict.fromkeys(_JIRA_AC_CUSTOM_FIELD_IDS)),
]


def _jira_field_value_to_plain_text(raw: object) -> str | None:
    """Normalize Jira field payloads (string, ADF doc, short lists) to plain text."""
    if raw is None:
        return None
    if isinstance(raw, (int, float, bool)):
        return None
    if isinstance(raw, str):
        t = raw.strip()
        return t if t else None
    if isinstance(raw, dict):
        if raw.get("type") == "doc" or "content" in raw:
            t = extract_adf_text(raw)
            s = t.strip() if t else ""
            return s if s else None
        if isinstance(raw.get("key"), str):
            return None
        return None
    if isinstance(raw, list):
        parts = [_jira_field_value_to_plain_text(x) for x in raw]
        joined = "\n".join(p for p in parts if p)
        return joined if joined.strip() else None
    return None


def _acceptance_criteria_from_fields(fields: dict[str, Any]) -> str | None:
    for fid in _JIRA_AC_CUSTOM_FIELD_IDS:
        text = _jira_field_value_to_plain_text(fields.get(fid))
        if not text:
            continue
        tl = text.lower()
        if len(text) < 12 and "\n" not in text:
            if not any(k in tl for k in ("given", "scenario", "when", "then", "accept", "http", "/api")):
                continue
        return text
    return None


def _acceptance_criteria_from_description(desc: str | None) -> str | None:
    """Many teams put Gherkin / AC under a heading inside the description."""
    if not isinstance(desc, str):
        return None
    s = desc.strip()
    if not s:
        return None
    low = s.lower()
    key = "acceptance criteria"
    idx = low.find(key)
    if idx < 0:
        return None
    after = s[idx + len(key) :].lstrip()
    after = re.sub(r"^[\s:\-#*=>\n]+", "", after)
    after = after.strip()
    return after if len(after) > 8 else None


def _stories_from_search_issues(data: dict[str, Any]) -> list[JiraStory]:
    stories: list[JiraStory] = []
    for issue in data.get("issues", []):
        fields = issue.get("fields", {})
        rendered_fields = issue.get("renderedFields", {})
        epic_key = None
        parent = fields.get("parent")
        if parent and isinstance(parent, dict):
            epic_key = parent.get("key")
        if not epic_key:
            el = fields.get("customfield_10014")
            if el:
                epic_key = el
        status_obj = fields.get("status")
        status = status_obj.get("name") if isinstance(status_obj, dict) else None
        desc: str | None = fields.get("description")
        if isinstance(desc, dict):
            desc = extract_adf_text(desc)
        elif desc is not None:
            desc = str(desc)
        if not desc:
            rd = rendered_fields.get("description")
            if isinstance(rd, str):
                cleaned = re.sub(r"<[^>]+>", " ", rd)
                desc = html.unescape(re.sub(r"\s+", " ", cleaned)).strip()
        acceptance = _acceptance_criteria_from_fields(fields)
        if not acceptance:
            acceptance = _acceptance_criteria_from_description(desc)
        pr = fields.get("priority")
        priority = pr.get("name") if isinstance(pr, dict) else None
        it = fields.get("issuetype")
        issue_type = it.get("name") if isinstance(it, dict) else None
        stories.append(
            JiraStory(
                id=issue.get("id", ""),
                key=issue.get("key", ""),
                summary=fields.get("summary", ""),
                description=desc,
                epic_key=epic_key,
                status=status,
                priority=priority,
                labels=fields.get("labels", []),
                assignee=fields.get("assignee", {}).get("displayName")
                if fields.get("assignee")
                else None,
                reporter=fields.get("reporter", {}).get("displayName")
                if fields.get("reporter")
                else None,
                created=fields.get("created"),
                updated=fields.get("updated"),
                issue_type=issue_type,
                acceptance_criteria=acceptance,
            )
        )
    return stories


def _issue_response_from_api_json(data: dict[str, Any], issue_key: str, jira_base_url: str | None) -> JiraIssueDetailResponse:
    fields = data.get("fields", {})
    comments: list[dict[str, str]] = []
    for c in fields.get("comment", {}).get("comments", []):
        body = c.get("body", "")
        if isinstance(body, dict):
            body = extract_adf_text(body)
        elif body is not None:
            body = str(body)
        comments.append(
            {
                "author": c.get("author", {}).get("displayName", ""),
                "body": body,
                "created": c.get("created", ""),
            }
        )
    attachments: list[dict[str, str]] = []
    for a in fields.get("attachment", []):
        attachments.append(
            {
                "filename": a.get("filename", ""),
                "url": a.get("content", ""),
                "author": a.get("author", {}).get("displayName", ""),
                "created": a.get("created", ""),
            }
        )
    desc: str | None = rendered_description_fallback(data, fields)

    return JiraIssueDetailResponse(
        key=data.get("key", issue_key),
        summary=fields.get("summary"),
        description=desc,
        jira_base_url=jira_base_url,
        status=fields.get("status", {}).get("name"),
        assignee=fields.get("assignee", {}).get("displayName") if fields.get("assignee") else None,
        reporter=fields.get("reporter", {}).get("displayName") if fields.get("reporter") else None,
        created=fields.get("created"),
        updated=fields.get("updated"),
        labels=fields.get("labels", []),
        comments=comments,
        attachments=attachments,
        raw=data,
    )


@router.get("/issue/{issue_key}", response_model=JiraIssueDetailResponse)
async def get_jira_issue(issue_key: str, request: Request) -> JiraIssueDetailResponse:
    req_id = request.headers.get("x-request-id") or request.headers.get("x-correlation-id")
    log_ctx = {"request_id": req_id, "jira_issue_key": issue_key}
    token = access_token_from_request(request)
    if token:
        try:
            cloud_id = await get_cloud_id_for_request(request)
            params = {
                "fields": "summary,description,status,assignee,reporter,created,updated,labels,comment,attachment",
                "expand": "renderedFields",
            }
            data = await cloud_get_json(token, cloud_id, f"/issue/{issue_key}", params)
            return _issue_response_from_api_json(data, issue_key, None)
        except HTTPException:
            raise
        except Exception as e:
            logger.error("Jira OAuth fetch failed: %s", e, extra=log_ctx)
            raise HTTPException(status_code=500, detail=f"Jira fetch failed: {e}") from e

    t0 = _jira_auth_tuple()
    if t0 is None:
        raise HTTPException(status_code=503, detail=JIRA_NOT_CONFIGURED_DETAIL)
    base_url, email, api_token = t0
    url = f"{base_url}/rest/api/3/issue/{issue_key}"
    params = {
        "fields": "summary,description,status,assignee,reporter,created,updated,labels,comment,attachment",
        "expand": "renderedFields",
    }
    auth = (email, api_token)
    headers = {"Accept": "application/json"}
    logger.info("Fetching Jira issue %s request_id=%s", issue_key, req_id)
    async with httpx.AsyncClient(timeout=20.0) as client:
        try:
            resp = await client.get(url, auth=auth, headers=headers, params=params)
            if resp.status_code == 404:
                raise HTTPException(status_code=404, detail=f"Jira issue {issue_key} not found.")
            if resp.status_code == 401:
                raise HTTPException(status_code=401, detail="Jira authentication failed.")
            resp.raise_for_status()
            data = resp.json()
        except httpx.HTTPStatusError as e:
            logger.error("Jira API error: %s", e, extra=log_ctx)
            raise HTTPException(status_code=502, detail=f"Jira API error: {e}") from e
        except HTTPException:
            raise
        except Exception as e:
            logger.error("Jira fetch failed: %s", e, extra=log_ctx)
            raise HTTPException(status_code=500, detail=f"Jira fetch failed: {e}") from e

    return _issue_response_from_api_json(data, issue_key, base_url)


def _jira_http_error_detail(resp: httpx.Response) -> str:
    t = (resp.text or "").strip()
    return (t[:500] + ("…" if len(t) > 500 else "")) or resp.reason_phrase


@router.post("/issue/{issue_key}/comment", response_model=JiraAddCommentResponse)
async def post_jira_issue_comment(
    issue_key: str,
    http_request: Request,
    payload: JiraAddCommentRequest,
) -> JiraAddCommentResponse:
    """Add a comment to a Jira issue (REST API v3). Supports OAuth Bearer or server PAT."""
    req_id = http_request.headers.get("x-request-id") or http_request.headers.get("x-correlation-id")
    log_ctx = {"request_id": req_id, "jira_issue_key": issue_key}
    plain = (payload.body or "").strip()
    if not plain:
        raise HTTPException(status_code=400, detail="Comment body cannot be empty.")
    jira_json: dict[str, Any] = {"body": plain_text_to_adf_doc(plain)}

    token = access_token_from_request(http_request)
    if token:
        try:
            cloud_id = await get_cloud_id_for_request(http_request)
            data = await cloud_post_json(token, cloud_id, f"/issue/{issue_key}/comment", jira_json)
        except HTTPException:
            raise
        except httpx.HTTPStatusError as e:
            st = e.response.status_code
            msg = _jira_http_error_detail(e.response)
            logger.error("Jira OAuth comment post HTTP %s: %s", st, msg, extra=log_ctx)
            if st == 401:
                raise HTTPException(status_code=401, detail="LOGIN_REQUIRED") from e
            if st == 404:
                raise HTTPException(status_code=404, detail=f"Jira issue {issue_key} not found.") from e
            if st == 403:
                raise HTTPException(
                    status_code=403, detail="Jira forbade adding a comment for this user or issue."
                ) from e
            raise HTTPException(status_code=502, detail=f"Jira API error: {msg}") from e
        except Exception as e:
            logger.error("Jira OAuth comment post failed: %s", e, extra=log_ctx)
            raise HTTPException(status_code=500, detail=f"Jira comment failed: {e}") from e
        if not isinstance(data, dict):
            return JiraAddCommentResponse()
        return JiraAddCommentResponse(id=str(data.get("id") or "") or None, self=str(data.get("self") or "") or None)

    t0 = _jira_auth_tuple()
    if t0 is None:
        raise HTTPException(status_code=503, detail=JIRA_NOT_CONFIGURED_DETAIL)
    base_url, email, api_token = t0
    url = f"{base_url}/rest/api/3/issue/{issue_key}/comment"
    auth = (email, api_token)
    headers = {"Accept": "application/json", "Content-Type": "application/json"}
    logger.info("Posting Jira comment on %s request_id=%s", issue_key, req_id)
    async with httpx.AsyncClient(timeout=30.0) as client:
        try:
            resp = await client.post(url, auth=auth, headers=headers, json=jira_json)
            if resp.status_code == 401:
                raise HTTPException(status_code=401, detail="Jira authentication failed.")
            if resp.status_code == 404:
                raise HTTPException(status_code=404, detail=f"Jira issue {issue_key} not found.")
            if resp.status_code == 403:
                raise HTTPException(
                    status_code=403, detail="Jira forbade adding a comment for this user or issue."
                )
            resp.raise_for_status()
            data = resp.json()
        except HTTPException:
            raise
        except httpx.HTTPStatusError as e:
            logger.error("Jira PAT comment post HTTP error: %s", e, extra=log_ctx)
            raise HTTPException(status_code=502, detail=f"Jira API error: {_jira_http_error_detail(e.response)}") from e
        except Exception as e:
            logger.error("Jira PAT comment post failed: %s", e, extra=log_ctx)
            raise HTTPException(status_code=500, detail=f"Jira comment failed: {e}") from e

    if not isinstance(data, dict):
        return JiraAddCommentResponse()
    return JiraAddCommentResponse(id=str(data.get("id") or "") or None, self=str(data.get("self") or "") or None)


@router.get("/projects", response_model=JiraProjectsResponse)
async def get_jira_projects(request: Request) -> JiraProjectsResponse:
    token = access_token_from_request(request)
    if token:
        try:
            cloud_id = await get_cloud_id_for_request(request)
            data = await cloud_get_json(
                token, cloud_id, "/project/search", {"orderBy": "name", "expand": "lead"}
            )
            return JiraProjectsResponse(projects=_projects_from_values(data), jira_configured=True)
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(status_code=502, detail=f"Jira API error: {e}") from e

    t0 = _jira_auth_tuple()
    if t0 is None:
        logger.info("Jira browse: projects skipped (credentials not set)")
        return JiraProjectsResponse(projects=[], jira_configured=False)
    base_url, email, api_token = t0
    url = f"{base_url}/rest/api/3/project/search"
    async with httpx.AsyncClient(timeout=20.0) as client:
        try:
            resp = await client.get(
                url,
                auth=(email, api_token),
                headers={"Accept": "application/json"},
                params={"orderBy": "name", "expand": "lead"},
            )
            if resp.status_code == 401:
                raise HTTPException(status_code=401, detail="Jira authentication failed.")
            resp.raise_for_status()
            data = resp.json()
        except httpx.HTTPStatusError as e:
            raise HTTPException(status_code=502, detail=f"Jira API error: {e}") from e
    return JiraProjectsResponse(projects=_projects_from_values(data), jira_configured=True)


@router.get("/sites")
async def get_jira_sites(request: Request) -> dict[str, Any]:
    """Accessible Jira Cloud sites for the OAuth token (multi-site account picker)."""
    token = access_token_from_request(request)
    if not token:
        raise HTTPException(status_code=401, detail="LOGIN_REQUIRED")
    try:
        resources = await fetch_accessible_resources(token)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Jira API error: {e}") from e
    sites = []
    for r in resources:
        url = str(r.get("url") or "").rstrip("/")
        sites.append(
            {
                "cloud_id": str(r.get("id") or ""),
                "url": url,
                "name": str(r.get("name") or url or r.get("id") or ""),
            }
        )
    active_cloud_id, active_site = cloud_prefs_from_request(request)
    active = pick_jira_cloud_resource(
        resources,
        preferred_cloud_id=active_cloud_id,
        preferred_site_url=active_site,
    )
    active_id = str(active.get("id") or "") if active else ""
    return {"sites": sites, "active_cloud_id": active_id, "jira_configured": True}


@router.get("/projects/{project_key}/statuses", response_model=JiraStatusesResponse)
async def get_jira_project_statuses(project_key: str, request: Request) -> JiraStatusesResponse:
    token = access_token_from_request(request)
    if token:
        try:
            cloud_id = await get_cloud_id_for_request(request)
            data = await cloud_get_json(token, cloud_id, f"/project/{project_key}/statuses")
            return JiraStatusesResponse(statuses=_statuses_from_project_statuses_payload(data), jira_configured=True)
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(status_code=502, detail=f"Jira API error: {e}") from e

    t0 = _jira_auth_tuple()
    if t0 is None:
        return JiraStatusesResponse(statuses=[], jira_configured=False)
    base_url, email, api_token = t0
    url = f"{base_url}/rest/api/3/project/{project_key}/statuses"
    async with httpx.AsyncClient(timeout=20.0) as client:
        try:
            resp = await client.get(url, auth=(email, api_token), headers={"Accept": "application/json"})
            if resp.status_code == 401:
                raise HTTPException(status_code=401, detail="Jira authentication failed.")
            resp.raise_for_status()
            data = resp.json()
        except httpx.HTTPStatusError as e:
            raise HTTPException(status_code=502, detail=f"Jira API error: {e}") from e
    return JiraStatusesResponse(statuses=_statuses_from_project_statuses_payload(data), jira_configured=True)


@router.get("/projects/{project_key}/epics", response_model=JiraEpicsResponse)
async def get_jira_project_epics(project_key: str, request: Request) -> JiraEpicsResponse:
    token = access_token_from_request(request)
    jql = f'project = "{project_key}" AND issuetype = Epic ORDER BY created DESC'
    payload: dict[str, Any] = {"jql": jql, "fields": ["summary", "created"], "maxResults": 100}

    if token:
        try:
            cloud_id = await get_cloud_id_for_request(request)
            data = await cloud_post_json(token, cloud_id, "/search/jql", payload)
            return JiraEpicsResponse(epics=_epics_from_search(data), jira_configured=True)
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(status_code=502, detail=f"Jira API error: {e}") from e

    t0 = _jira_auth_tuple()
    if t0 is None:
        return JiraEpicsResponse(epics=[], jira_configured=False)
    base_url, email, api_token = t0
    url = f"{base_url}/rest/api/3/search/jql"
    headers = {"Accept": "application/json", "Content-Type": "application/json"}
    async with httpx.AsyncClient(timeout=20.0) as client:
        try:
            resp = await client.post(url, auth=(email, api_token), headers=headers, json=payload)
            if resp.status_code == 401:
                raise HTTPException(status_code=401, detail="Jira authentication failed.")
            resp.raise_for_status()
            data = resp.json()
        except httpx.HTTPStatusError as e:
            raise HTTPException(status_code=502, detail=f"Jira API error: {e}") from e
    return JiraEpicsResponse(epics=_epics_from_search(data), jira_configured=True)


@router.get("/projects/{project_key}/issue-counts", response_model=JiraProjectIssueCounts)
async def get_jira_project_issue_counts(project_key: str, request: Request) -> JiraProjectIssueCounts:
    """JQL totals for epics, stories, and unresolved bugs (statusCategory != Done)."""
    pk = (project_key or "").strip()
    if not pk or any(c in pk for c in ('"', "'", "\\")):
        raise HTTPException(status_code=400, detail="Invalid project key")
    jql_epic = f'project = "{pk}" AND issuetype = Epic'
    jql_story = f'project = "{pk}" AND issuetype in (Story, "User Story")'
    jql_bug = f'project = "{pk}" AND issuetype = Bug AND statusCategory != Done'

    token = access_token_from_request(request)
    if token:
        try:
            cloud_id = await get_cloud_id_for_request(request)
            epic_n, story_n, bug_n = await asyncio.gather(
                _jql_total_oauth(token, cloud_id, jql_epic),
                _jql_total_oauth(token, cloud_id, jql_story),
                _jql_total_oauth(token, cloud_id, jql_bug),
            )
            return JiraProjectIssueCounts(
                project_key=pk,
                epic_total=epic_n,
                story_total=story_n,
                open_bug_total=bug_n,
                jira_configured=True,
            )
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(status_code=502, detail=f"Jira API error: {e}") from e

    t0 = _jira_auth_tuple()
    if t0 is None:
        return JiraProjectIssueCounts(
            project_key=pk, epic_total=0, story_total=0, open_bug_total=0, jira_configured=False
        )
    base_url, email, api_token = t0
    try:
        epic_n, story_n, bug_n = await asyncio.gather(
            _jql_total_pat(base_url, email, api_token, jql_epic),
            _jql_total_pat(base_url, email, api_token, jql_story),
            _jql_total_pat(base_url, email, api_token, jql_bug),
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Jira API error: {e}") from e
    return JiraProjectIssueCounts(
        project_key=pk,
        epic_total=epic_n,
        story_total=story_n,
        open_bug_total=bug_n,
        jira_configured=True,
    )


@router.get("/projects/{project_key}/sprints/active", response_model=JiraActiveSprintsResponse)
async def get_jira_project_active_sprints(project_key: str, request: Request) -> JiraActiveSprintsResponse:
    """Sprints via Jira Agile REST: boards for project, then `state=active,future` (current + upcoming).

    Many teams have no strictly *active* sprint at a given moment; including *future* keeps the dropdown useful.
    """
    token = access_token_from_request(request)
    params_boards = {"projectKeyOrId": project_key}

    async def load_boards_and_sprints_pat(base_url: str, email: str, api_token: str) -> list[JiraActiveSprint]:
        board_url = f"{base_url}/rest/agile/1.0/board"
        headers = {"Accept": "application/json"}
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.get(board_url, auth=(email, api_token), headers=headers, params=params_boards)
            if resp.status_code == 401:
                raise HTTPException(status_code=401, detail="Jira authentication failed.")
            resp.raise_for_status()
            board_data = resp.json()
        values = board_data.get("values", []) if isinstance(board_data, dict) else []
        boards = _boards_ordered_scrum_first(values)
        collected: list[JiraActiveSprint] = []
        seen_ids: set[int] = set()
        async with httpx.AsyncClient(timeout=20.0) as client:
            for b in boards:
                bid = b.get("id")
                if bid is None:
                    continue
                bid_int = int(bid)
                sp_url = f"{base_url}/rest/agile/1.0/board/{bid_int}/sprint"
                resp = await client.get(
                    sp_url, auth=(email, api_token), headers=headers, params={"state": "active,future"}
                )
                if resp.status_code == 404:
                    continue
                resp.raise_for_status()
                sp_data = resp.json()
                for row in _active_sprints_from_board_payload(sp_data, bid_int):
                    if row.id not in seen_ids:
                        seen_ids.add(row.id)
                        collected.append(row)
        return collected

    if token:
        try:
            cloud_id = await get_cloud_id_for_request(request)
            board_data = await cloud_agile_get_json(token, cloud_id, "/board", params_boards)
            values = board_data.get("values", []) if isinstance(board_data, dict) else []
            boards = _boards_ordered_scrum_first(values)
            collected: list[JiraActiveSprint] = []
            seen_ids: set[int] = set()
            for b in boards:
                bid = b.get("id")
                if bid is None:
                    continue
                bid_int = int(bid)
                try:
                    sp_data = await cloud_agile_get_json(
                        token, cloud_id, f"/board/{bid_int}/sprint", {"state": "active,future"}
                    )
                except HTTPException as e:
                    if e.status_code == 404:
                        continue
                    raise
                for row in _active_sprints_from_board_payload(sp_data, bid_int):
                    if row.id not in seen_ids:
                        seen_ids.add(row.id)
                        collected.append(row)
            return JiraActiveSprintsResponse(sprints=collected, jira_configured=True)
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(status_code=502, detail=f"Jira API error: {e}") from e

    t0 = _jira_auth_tuple()
    if t0 is None:
        return JiraActiveSprintsResponse(sprints=[], jira_configured=False)
    base_url, email, api_token = t0
    try:
        collected = await load_boards_and_sprints_pat(base_url, email, api_token)
        return JiraActiveSprintsResponse(sprints=collected, jira_configured=True)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Jira API error: {e}") from e


def _partner_keys_from_issuelinks(story_key: str, issuelinks: list[Any]) -> list[str]:
    """Collect keys on the other end of each issue link (not the story itself)."""
    out: list[str] = []
    for link in issuelinks or []:
        if not isinstance(link, dict):
            continue
        inward = link.get("inwardIssue")
        outward = link.get("outwardIssue")
        for side in (inward, outward):
            if not isinstance(side, dict):
                continue
            k = side.get("key")
            if isinstance(k, str) and k.strip() and k.strip() != story_key:
                out.append(k.strip())
    return out


def _is_bug_issuetype(type_name: str | None) -> bool:
    if not type_name:
        return False
    t = type_name.strip().lower()
    if t in ("bug", "defect", "problem"):
        return True
    if "sub-bug" in t or t == "sub defect":
        return True
    if "bug" in t and "debug" not in t and "buggy" not in t:
        return True
    return False


def _priority_to_severity_band(priority_name: str | None) -> str:
    if not priority_name:
        return "Medium"
    n = priority_name.strip().lower()
    if any(x in n for x in ("highest", "critical", "blocker", "severe", "p0")):
        return "Critical"
    if any(x in n for x in ("high", "major", "p1")):
        return "High"
    return "Medium"


def _reason_excerpt_from_issue(issue: dict[str, Any], max_len: int = 320) -> str:
    fields = issue.get("fields") or {}
    full = rendered_description_fallback(issue, fields) or ""
    if not full.strip():
        d = fields.get("description")
        if isinstance(d, dict):
            full = extract_adf_text(d) or ""
        elif d is not None:
            full = str(d)
    one_line = " ".join(full.split())
    if len(one_line) > max_len:
        return one_line[: max_len - 1] + "…"
    if one_line.strip():
        return one_line.strip()
    return str(fields.get("summary") or "").strip() or "—"


def _test_case_label_from_bug_summary(summary: str | None) -> str:
    s = (summary or "").strip()
    if s.lower().startswith("[behave]"):
        s = s[8:].lstrip(" \t—:-")
    return s or "—"


_JIRA_LINKED_BUG_SEARCH_FIELDS = [
    "summary",
    "description",
    "priority",
    "issuetype",
    "status",
]


@router.post("/linked-bugs", response_model=JiraLinkedBugsResponse)
async def post_jira_linked_bugs(body: JiraLinkedBugsRequest, request: Request) -> JiraLinkedBugsResponse:
    """Return Bug-type issues linked (e.g. Relates) to the given user story keys."""
    keys_in = [str(k).strip() for k in (body.story_keys or []) if str(k).strip() and "-" in str(k)]
    keys_in = list(dict.fromkeys(keys_in))

    token = access_token_from_request(request)
    t0 = _jira_auth_tuple()
    configured = bool(token) or t0 is not None

    if not keys_in:
        return JiraLinkedBugsResponse(bugs=[], jira_configured=configured)

    bug_to_stories: dict[str, list[str]] = {}

    if token:
        try:
            cloud_id = await get_cloud_id_for_request(request)
        except HTTPException as exc:
            d = exc.detail
            msg = d if isinstance(d, str) else "Jira OAuth failed"
            raise HTTPException(status_code=exc.status_code, detail=msg) from exc
        for story_key in keys_in:
            try:
                data = await cloud_get_json(
                    token,
                    cloud_id,
                    f"/issue/{story_key}",
                    {"fields": "issuelinks"},
                )
            except HTTPException:
                continue
            except Exception as e:
                logger.warning("linked_bugs_story_fetch_failed story=%s err=%s", story_key, e)
                continue
            fields = data.get("fields") or {}
            partners = _partner_keys_from_issuelinks(story_key, fields.get("issuelinks") or [])
            for bk in partners:
                bug_to_stories.setdefault(bk, []).append(story_key)
    elif t0 is not None:
        base_url, email, api_token = t0
        url_tpl = f"{base_url}/rest/api/3/issue/{{key}}"
        auth = (email, api_token)
        headers = {"Accept": "application/json"}
        async with httpx.AsyncClient(timeout=25.0) as client:
            for story_key in keys_in:
                try:
                    resp = await client.get(
                        url_tpl.format(key=story_key),
                        auth=auth,
                        headers=headers,
                        params={"fields": "issuelinks"},
                    )
                    if resp.status_code == 404:
                        continue
                    resp.raise_for_status()
                    data = resp.json()
                except Exception as e:
                    logger.warning("linked_bugs_story_fetch_failed story=%s err=%s", story_key, e)
                    continue
                fields = data.get("fields") or {}
                partners = _partner_keys_from_issuelinks(story_key, fields.get("issuelinks") or [])
                for bk in partners:
                    bug_to_stories.setdefault(bk, []).append(story_key)
    else:
        return JiraLinkedBugsResponse(bugs=[], jira_configured=False)

    candidate_keys = list(bug_to_stories.keys())
    if not candidate_keys:
        return JiraLinkedBugsResponse(bugs=[], jira_configured=True)

    rows: list[JiraLinkedBugRow] = []
    chunk_size = 40

    try:

        async def _search_chunk_oauth(chunk: list[str]) -> dict[str, Any]:
            quoted = ", ".join(f'"{k}"' for k in chunk)
            jql = f"key in ({quoted})"
            payload: dict[str, Any] = {
                "jql": jql,
                "fields": _JIRA_LINKED_BUG_SEARCH_FIELDS,
                "expand": "renderedFields",
                "maxResults": 100,
            }
            return await cloud_post_json(token, cloud_id, "/search/jql", payload, timeout=30.0)  # type: ignore[arg-type]

        async def _search_chunk_pat(chunk: list[str]) -> dict[str, Any]:
            assert t0 is not None
            base_url, email, api_token = t0
            url = f"{base_url}/rest/api/3/search/jql"
            quoted = ", ".join(f'"{k}"' for k in chunk)
            jql = f"key in ({quoted})"
            payload: dict[str, Any] = {
                "jql": jql,
                "fields": _JIRA_LINKED_BUG_SEARCH_FIELDS,
                "expand": "renderedFields",
                "maxResults": 100,
            }
            async with httpx.AsyncClient(timeout=30.0) as client:
                resp = await client.post(
                    url, auth=(email, api_token), json=payload, headers={"Accept": "application/json"}
                )
                if resp.status_code != 200:
                    raise HTTPException(status_code=resp.status_code, detail=_jira_http_error_detail(resp))
                return resp.json()

        for i in range(0, len(candidate_keys), chunk_size):
            chunk = candidate_keys[i : i + chunk_size]
            if token:
                data = await _search_chunk_oauth(chunk)
            else:
                data = await _search_chunk_pat(chunk)
            for issue in data.get("issues") or []:
                if not isinstance(issue, dict):
                    continue
                bug_key = str(issue.get("key") or "").strip()
                if not bug_key:
                    continue
                fields = issue.get("fields") or {}
                it = fields.get("issuetype")
                type_name = it.get("name") if isinstance(it, dict) else None
                if not _is_bug_issuetype(type_name):
                    continue
                pr = fields.get("priority")
                pr_name = pr.get("name") if isinstance(pr, dict) else None
                summary = fields.get("summary")
                stories_for = bug_to_stories.get(bug_key) or []
                story_key = stories_for[0] if stories_for else ""
                rows.append(
                    JiraLinkedBugRow(
                        id=bug_key,
                        bug_key=bug_key,
                        story_key=story_key,
                        test_case=_test_case_label_from_bug_summary(summary if isinstance(summary, str) else None),
                        severity=_priority_to_severity_band(pr_name),
                        reason=_reason_excerpt_from_issue(issue),
                    )
                )
    except HTTPException:
        raise
    except Exception as e:
        logger.error("linked_bugs_search_failed %s", e)
        raise HTTPException(status_code=502, detail=f"Jira search failed: {e}") from e

    rows.sort(key=lambda r: r.bug_key)
    return JiraLinkedBugsResponse(bugs=rows, jira_configured=True)


@router.post("/stories", response_model=JiraStoriesResponse)
async def get_jira_stories_by_epics(body: JiraStoriesRequest, request: Request) -> JiraStoriesResponse:
    if not body.epic_keys:
        token = access_token_from_request(request)
        t0 = _jira_auth_tuple()
        configured = bool(token) or t0 is not None
        return JiraStoriesResponse(stories=[], jira_configured=configured)

    epic_keys_str = ", ".join(f'"{k}"' for k in body.epic_keys)
    epic_clause = f'("Epic Link" in ({epic_keys_str}) OR parent in ({epic_keys_str}))'
    jql = f"({epic_clause})"
    if body.sprint_id is not None:
        jql += f" AND sprint = {int(body.sprint_id)}"
    if body.status:
        jql += f' AND status = "{body.status}"'
    jql += " ORDER BY summary ASC"
    payload: dict[str, Any] = {
        "jql": jql,
        "fields": _JIRA_STORY_SEARCH_FIELDS,
        "expand": "renderedFields",
    }

    token = access_token_from_request(request)
    if token:
        try:
            cloud_id = await get_cloud_id_for_request(request)
            data = await cloud_post_json(token, cloud_id, "/search/jql", payload, timeout=30.0)
            return JiraStoriesResponse(stories=_stories_from_search_issues(data), jira_configured=True)
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(status_code=502, detail=f"Jira API error: {e}") from e

    t0 = _jira_auth_tuple()
    if t0 is None:
        return JiraStoriesResponse(stories=[], jira_configured=False)
    base_url, email, api_token = t0
    url = f"{base_url}/rest/api/3/search/jql"
    headers = {"Accept": "application/json", "Content-Type": "application/json"}
    async with httpx.AsyncClient(timeout=30.0) as client:
        try:
            resp = await client.post(url, auth=(email, api_token), headers=headers, json=payload)
            if resp.status_code == 401:
                raise HTTPException(status_code=401, detail="Jira authentication failed.")
            resp.raise_for_status()
            data = resp.json()
        except httpx.HTTPStatusError as e:
            raise HTTPException(status_code=502, detail=f"Jira API error: {e}") from e
    return JiraStoriesResponse(stories=_stories_from_search_issues(data), jira_configured=True)
