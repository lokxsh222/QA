from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field


class JiraIssueDetailResponse(BaseModel):
    key: str
    summary: str | None = None
    description: str | None = None
    jira_base_url: str | None = None
    status: str | None = None
    assignee: str | None = None
    reporter: str | None = None
    created: str | None = None
    updated: str | None = None
    labels: list[str] = []
    comments: list[dict[str, str]] = []
    attachments: list[dict[str, str]] = []
    raw: dict[str, Any] | None = None


class JiraProject(BaseModel):
    id: str
    key: str
    name: str
    avatar_url: str | None = None
    archived: bool = False
    project_type_key: str | None = None
    lead_display_name: str | None = None


class JiraProjectIssueCounts(BaseModel):
    project_key: str
    epic_total: int = 0
    story_total: int = 0
    open_bug_total: int = 0
    jira_configured: bool = True


class JiraProjectsResponse(BaseModel):
    projects: list[JiraProject] = []
    jira_configured: bool = True


class JiraEpic(BaseModel):
    id: str
    key: str
    summary: str


class JiraEpicsResponse(BaseModel):
    epics: list[JiraEpic] = []
    jira_configured: bool = True


class JiraStory(BaseModel):
    id: str
    key: str
    summary: str
    description: str | None = None
    epic_key: str | None = None
    status: str | None = None
    priority: str | None = None
    labels: list[str] = []
    assignee: str | None = None
    reporter: str | None = None
    created: str | None = None
    updated: str | None = None
    issue_type: str | None = None
    acceptance_criteria: str | None = None


class JiraActiveSprint(BaseModel):
    """Sprint row from Jira Agile API (numeric id is used in JQL `sprint = ...`)."""

    id: int
    name: str
    state: str | None = None
    board_id: int


class JiraActiveSprintsResponse(BaseModel):
    sprints: list[JiraActiveSprint] = []
    jira_configured: bool = True


class JiraStoriesRequest(BaseModel):
    epic_keys: list[str] = Field(default_factory=list)
    status: str | None = None
    sprint_id: int | None = None


class JiraStoriesResponse(BaseModel):
    stories: list[JiraStory] = []
    jira_configured: bool = True


class JiraStatus(BaseModel):
    id: str
    name: str
    category: str | None = None


class JiraStatusesResponse(BaseModel):
    statuses: list[JiraStatus] = []
    jira_configured: bool = True


class JiraAddCommentRequest(BaseModel):
    """Plain-text comment body (posted to Jira as ADF)."""

    body: str = Field(..., description="Comment text as entered by the user.")


class JiraAddCommentResponse(BaseModel):
    id: str | None = None
    self: str | None = None


class JiraLinkedBugsRequest(BaseModel):
    """User story keys (e.g. QA-101) to scan for linked Jira issues."""

    story_keys: list[str] = Field(default_factory=list)


class JiraLinkedBugRow(BaseModel):
    """Bug linked to a story via issue links (e.g. Relates), for Retest UI."""

    id: str = Field(description="Stable row id; usually same as bug_key")
    bug_key: str
    story_key: str
    test_case: str
    severity: str = Field(description="Medium | High | Critical for UI badges")
    reason: str = ""


class JiraLinkedBugsResponse(BaseModel):
    bugs: list[JiraLinkedBugRow] = []
    jira_configured: bool = True
