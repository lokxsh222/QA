"""
Vendored from QA-Agent-FeatureCreation shared/engines/feature_creation_logic.py.
Keep in sync: sanitize + validate for Behave Gherkin before writing .feature files.
"""

from __future__ import annotations

import re

_STEP_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r'^Given the request method is "(GET|POST|PUT|PATCH|DELETE)"$'),
    re.compile(r'^And the request method is "(GET|POST|PUT|PATCH|DELETE)"$'),
    re.compile(r'^And the request endpoint is "[^\"]+"$'),
    re.compile(r'^Given the request endpoint is "[^\"]+"$'),
    re.compile(r"^And the endpoint template variables are:$"),
    re.compile(r"^Given the endpoint template variables are:$"),
    re.compile(r"^And the request query parameters are:$"),
    re.compile(r"^Given the request query parameters are:$"),
    re.compile(r"^And the request JSON body is:$"),
    re.compile(r"^Given the request JSON body is:$"),
    re.compile(r"^And the request body is empty$"),
    re.compile(r"^Given the request body is empty$"),
    re.compile(r"^When the request is sent$"),
    re.compile(r"^Then the response status code should be \d{3}$"),
    re.compile(r"^And the response status code should be \d{3}$"),
    re.compile(r"^Then the response should be valid JSON$"),
    re.compile(r"^And the response should be valid JSON$"),
    re.compile(r'^Then the response JSON at "[^\"]+" should exist$'),
    re.compile(r'^And the response JSON at "[^\"]+" should exist$'),
    re.compile(r'^Then the response JSON at "[^\"]+" should equal:$'),
    re.compile(r'^And the response JSON at "[^\"]+" should equal:$'),
    # QA-Agent-Frontend-Testing Playwright UI steps (Web App path).
    re.compile(r"^Given the QA frontend app is loaded$"),
    re.compile(r"^And the QA frontend app is loaded$"),
    re.compile(r'^When the user navigates to path "[^"]*"$'),
    re.compile(r'^And the user navigates to path "[^"]*"$'),
    re.compile(r'^When the user clicks the selector "[^"]*"$'),
    re.compile(r'^And the user clicks the selector "[^"]*"$'),
    re.compile(r'^When the user performs action "[^"]*"$'),
    re.compile(r'^And the user performs action "[^"]*"$'),
    re.compile(r'^Then the page should contain text "[^"]*"$'),
    re.compile(r'^And the page should contain text "[^"]*"$'),
)


def _is_step_line(text: str) -> bool:
    return text.startswith(("Given ", "When ", "Then ", "And "))


def _match_step_line(text: str) -> bool:
    return any(pattern.match(text) for pattern in _STEP_PATTERNS)


def _leading_space_count(line: str) -> int:
    if not line:
        return 0
    n = 0
    for ch in line:
        if ch in (" ", "\t"):
            n += 1
        else:
            break
    return n


def _reindent_gherkin_docstrings(content: str) -> tuple[str, list[str]]:
    r"""Docstring content must be indented deeper than the opening delimiter line (Behave BAD-INDENT)."""
    fixes: list[str] = []
    out = list(content.splitlines())
    n = len(out)
    i = 0
    while i < n - 1:
        st = out[i].strip()
        is_docstring_step = st.startswith(("Given ", "And ", "When ", "Then ")) and (
            st.endswith(" are:")
            or st.endswith("equal:")
            or (st.endswith("is:") and "JSON body" in st)
        )
        if is_docstring_step and i + 1 < n and out[i + 1].strip() == '"""':
            open_idx = i + 1
            open_lead = _leading_space_count(out[open_idx])
            min_inner = open_lead + 2
            j = open_idx + 1
            while j < n and out[j].strip() != '"""':
                raw = out[j]
                if not raw.strip():
                    j += 1
                    continue
                cur = _leading_space_count(raw)
                if cur < min_inner:
                    body = raw.lstrip()
                    out[j] = (" " * min_inner) + body
                    fixes.append(f"Re-indented docstring line {j + 1} to {min_inner} spaces")
                j += 1
        i += 1
    return "\n".join(out), fixes


def sanitize_feature_content(content: str) -> tuple[str, list[str]]:
    all_fixes: list[str] = []
    content, dfixes = _reindent_gherkin_docstrings(content)
    all_fixes.extend(dfixes)
    updated: list[str] = []
    for raw_line in content.splitlines():
        line = raw_line
        stripped = line.strip()
        indent = line[: len(line) - len(line.lstrip())]
        if stripped.startswith("And the response status code should be "):
            line = indent + "Then" + stripped[len("And") :]
            all_fixes.append("Normalized status code line to use Then")
        updated.append(line)
    return "\n".join(updated), all_fixes


def _step_opens_docstring_block(st: str) -> bool:
    if not st.startswith(("Given ", "And ", "When ", "Then ")):
        return False
    return (
        st.endswith(" are:")
        or st.endswith("equal:")
        or (st.endswith("is:") and "JSON body" in st)
    )


def _validate_docstring_block_indents(lines: list[str]) -> list[str]:
    errors: list[str] = []
    n = len(lines)
    i = 0
    while i < n - 1:
        st = lines[i].strip()
        if _step_opens_docstring_block(st) and i + 1 < n and lines[i + 1].strip() == '"""':
            open_lead = _leading_space_count(lines[i + 1])
            min_inner = open_lead + 2
            j = i + 2
            while j < n and lines[j].strip() != '"""':
                if lines[j].strip() and _leading_space_count(lines[j]) < min_inner:
                    errors.append(
                        f"Line {j + 1}: docstring line must be indented with at least {min_inner} leading spaces"
                    )
                j += 1
        i += 1
    return errors


def validate_feature_content(content: str) -> list[str]:
    errors: list[str] = []
    lines = content.splitlines()
    n = len(lines)
    for idx, line in enumerate(lines, start=1):
        text = line.strip()
        if _is_step_line(text) and not _match_step_line(text):
            errors.append(f"Line {idx}: invalid step line: {text}")
        if text in {
            "Given the endpoint template variables are:",
            "And the endpoint template variables are:",
            "Given the request query parameters are:",
            "And the request query parameters are:",
            "Given the request JSON body is:",
            "And the request JSON body is:",
            'Then the response JSON at "<PATH>" should equal:',
            'And the response JSON at "<PATH>" should equal:',
        }:
            continue
        if _step_opens_docstring_block(text) and idx < n:
            if lines[idx].strip() != '"""':
                errors.append(
                    f"Line {idx}: docstring block must start with triple-quoted string opener on the next line"
                )
    errors.extend(_validate_docstring_block_indents(lines))
    return errors


def sanitize_for_persist(content: str) -> tuple[str, list[str], list[str]]:
    """
    Re-indent bad docstrings, then run validation. Returns (text, fix_messages, errors).
    If errors is non-empty, caller should reject the write and surface the messages.
    """
    text, fixes = sanitize_feature_content(content)
    errs = validate_feature_content(text)
    return text, fixes, errs
