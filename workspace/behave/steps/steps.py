import os
import json
import re
import requests
import urllib3
from behave import given, when, then

# Suppress insecure request warnings for test runs (we intentionally disable cert verification)
urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

# -----------------------------
# Configuration
# -----------------------------

API_BASE_URL = os.getenv("API_BASE_URL")
if not API_BASE_URL:
    raise RuntimeError("API_BASE_URL must be set to the base URL of the API under test")
API_BASE_URL = API_BASE_URL.rstrip("/")

SUPPORTED_METHODS = {"GET", "POST", "PUT", "PATCH", "DELETE"}


# -----------------------------
# Internal helpers
# -----------------------------

def _ensure_context(context):
    """
    Initialize per-scenario state if it doesn't exist.
    This avoids relying on an environment.py hook (keeps everything self-contained).
    """
    if not hasattr(context, "session"):
        context.session = requests.Session()
        # Do not verify SSL certificates for requests made during test runs
        # (necessary for testing against dev servers with self-signed certs)
        context.session.verify = False

    if not hasattr(context, "request"):
        context.request = {
            "method": None,
            "endpoint_template": None,   # endpoint possibly containing {vars}
            "template_vars": {},         # dict of string substitutions
            "query_params": {},         # dict of query string parameters
            "json_body": None,           # parsed JSON body (Python obj) or None
        }

    # Response holders
    if not hasattr(context, "response"):
        context.response = None
    if not hasattr(context, "response_json"):
        context.response_json = None


def _parse_json_docstring(context, purpose: str):
    """
    Parse JSON from a Behave docstring (context.text).
    Raises AssertionError with a readable message on failure.
    """
    raw = getattr(context, "text", None)
    if raw is None:
        raise AssertionError(f"Missing JSON docstring for: {purpose}")

    raw_stripped = raw.strip()
    if raw_stripped == "":
        raise AssertionError(f"Empty JSON docstring for: {purpose}")

    try:
        return json.loads(raw_stripped)
    except Exception as e:
        raise AssertionError(
            f"Invalid JSON docstring for: {purpose}\n"
            f"Error: {e}\n"
            f"Docstring:\n{raw}"
        )


def _render_endpoint(endpoint_template: str, template_vars: dict):
    """
    Render endpoint_template by replacing {var} occurrences using template_vars.
    All template values must be strings (per your requirement).
    """
    if endpoint_template is None:
        raise AssertionError("Request endpoint was not set")

    # Find all template placeholders like {id}
    placeholders = re.findall(r"{([^{}]+)}", endpoint_template)

    # Verify all placeholders are present
    missing = [p for p in placeholders if p not in template_vars]
    if missing:
        raise AssertionError(
            f"Missing endpoint template variables: {missing}\n"
            f"Endpoint template: {endpoint_template}\n"
            f"Provided variables: {list(template_vars.keys())}"
        )

    # Ensure all template vars are strings
    non_string = {k: v for k, v in template_vars.items() if not isinstance(v, str)}
    if non_string:
        raise AssertionError(
            "All endpoint template variables must be strings.\n"
            f"Non-string values: {non_string}"
        )

    # Replace placeholders
    rendered = endpoint_template
    for key in placeholders:
        rendered = rendered.replace("{" + key + "}", template_vars[key])

    return rendered


def _tokenize_path(path: str):
    """
    Tokenize a simple dot/bracket path:
      - user.id
      - items[0].name
      - items[0].tags[1]
    Returns a list of tokens: strings for dict keys and ints for list indexes.
    """
    if path is None:
        raise AssertionError("JSON path cannot be empty")

    p = path.strip()
    if p == "":
        raise AssertionError("JSON path cannot be empty")

    tokens = []
    i = 0
    while i < len(p):
        ch = p[i]

        if ch == ".":
            i += 1
            continue

        if ch == "[":
            end = p.find("]", i)
            if end == -1:
                raise AssertionError(f"Invalid JSON path (missing ']'): {path}")
            idx_str = p[i + 1:end].strip()
            if not idx_str.isdigit():
                raise AssertionError(f"Invalid JSON path index '{idx_str}' in: {path}")
            tokens.append(int(idx_str))
            i = end + 1
            continue

        # Parse key name until '.', '[' or end
        j = i
        while j < len(p) and p[j] not in ".[":
            j += 1
        key = p[i:j].strip()
        if key == "":
            raise AssertionError(f"Invalid JSON path near position {i} in: {path}")
        tokens.append(key)
        i = j

    return tokens


def _get_json_at_path(data, path: str):
    """
    Walk through 'data' using tokens from _tokenize_path.
    Raises AssertionError on missing keys/index errors with a readable message.
    """
    tokens = _tokenize_path(path)
    cur = data

    for t in tokens:
        if isinstance(t, str):
            if not isinstance(cur, dict):
                raise AssertionError(
                    f"JSON path error at '{t}': expected object/dict but found {type(cur).__name__}\n"
                    f"Path: {path}\n"
                    f"Current value: {cur}"
                )
            if t not in cur:
                raise AssertionError(
                    f"JSON path error: key '{t}' not found\n"
                    f"Path: {path}\n"
                    f"Available keys: {list(cur.keys())}"
                )
            cur = cur[t]
        else:
            # list index
            if not isinstance(cur, list):
                raise AssertionError(
                    f"JSON path error at index [{t}]: expected array/list but found {type(cur).__name__}\n"
                    f"Path: {path}\n"
                    f"Current value: {cur}"
                )
            if t < 0 or t >= len(cur):
                raise AssertionError(
                    f"JSON path error: index [{t}] out of range (len={len(cur)})\n"
                    f"Path: {path}"
                )
            cur = cur[t]

    return cur


def _require_response_json(context):
    """
    Ensure we have a response and it is parsed as JSON (JSON-only requirement).
    """
    if getattr(context, "response", None) is None:
        raise AssertionError("No response found. Did you send the request?")

    if getattr(context, "response_json", None) is None:
        # Try parse once
        try:
            context.response_json = context.response.json()
        except Exception as e:
            body_preview = (context.response.text or "")[:500]
            raise AssertionError(
                "Response is not valid JSON (JSON-only test mode).\n"
                f"Error: {e}\n"
                f"Status: {context.response.status_code}\n"
                f"Body preview (first 500 chars):\n{body_preview}"
            )
    return context.response_json


# -----------------------------
# Steps: Request setup
# -----------------------------

@given('the request method is "{method}"')
def step_given_request_method(context, method):
    _ensure_context(context)
    m = method.strip().upper()
    if m not in SUPPORTED_METHODS:
        raise AssertionError(
            f"Unsupported HTTP method '{method}'. Supported: {sorted(SUPPORTED_METHODS)}"
        )
    context.request["method"] = m


@given('the request endpoint is "{endpoint}"')
def step_given_request_endpoint(context, endpoint):
    _ensure_context(context)
    # Endpoint is stored as a template (may contain {vars})
    context.request["endpoint_template"] = endpoint.strip()


@given("the endpoint template variables are:")
def step_given_endpoint_template_variables(context):
    _ensure_context(context)
    obj = _parse_json_docstring(context, purpose="endpoint template variables")

    if not isinstance(obj, dict):
        raise AssertionError(
            "Endpoint template variables must be a JSON object (dictionary).\n"
            f"Got: {type(obj).__name__}"
        )

    # Enforce string values only (per your requirement)
    bad = {k: v for k, v in obj.items() if not isinstance(v, str)}
    if bad:
        raise AssertionError(
            "All endpoint template variables must be strings.\n"
            f"Non-string values: {bad}"
        )

    context.request["template_vars"] = obj


@given("the request JSON body is:")
def step_given_request_json_body(context):
    _ensure_context(context)
    body = _parse_json_docstring(context, purpose="request JSON body")
    context.request["json_body"] = body


@given("the request body is empty")
def step_given_request_body_empty(context):
    _ensure_context(context)
    context.request["json_body"] = None


@given("the request query parameters are:")
def step_given_request_query_params(context):
    _ensure_context(context)
    obj = _parse_json_docstring(context, purpose="request query parameters")

    if not isinstance(obj, dict):
        raise AssertionError(
            "Request query parameters must be a JSON object (dictionary).\n"
            f"Got: {type(obj).__name__}"
        )

    # Enforce string values for query params
    bad = {k: v for k, v in obj.items() if not isinstance(v, str)}
    if bad:
        raise AssertionError(
            "All query parameter values must be strings.\n"
            f"Non-string values: {bad}"
        )

    context.request["query_params"] = obj


# -----------------------------
# Steps: Send request
# -----------------------------

@when("the request is sent")
def step_when_request_sent(context):
    _ensure_context(context)

    method = context.request.get("method")
    if not method:
        raise AssertionError("Request method was not set")
    endpoint_template = context.request.get("endpoint_template")
    if not endpoint_template:
        raise AssertionError("Request endpoint was not set")

    template_vars = context.request.get("template_vars", {}) or {}
    endpoint = _render_endpoint(endpoint_template, template_vars)

    # Build full URL
    # endpoint may be "/v1/items" or "v1/items" — normalize
    if not endpoint.startswith("/"):
        endpoint = "/" + endpoint
    url = API_BASE_URL + endpoint

    # Query parameters (appended to URL for all methods)
    query_params = context.request.get("query_params", {}) or {}

    # Body rules: ignore JSON body for GET (per your requirement)
    json_body = context.request.get("json_body", None)
    if method == "GET":
        json_body = None

    try:
        context.response = context.session.request(
            method=method,
            url=url,
            params=query_params if query_params else None,
            json=json_body
        )
    except Exception as e:
        raise AssertionError(
            "Request failed to send.\n"
            f"Error: {e}\n"
            f"Method: {method}\n"
            f"URL: {url}"
        )

    # JSON-only response mode: parse immediately for better failure messages
    try:
        context.response_json = context.response.json()
    except Exception:
        context.response_json = None  # let assertion step show a detailed message if needed


# -----------------------------
# Steps: Assertions
# -----------------------------

@then("the response status code should be {code:d}")
def step_then_status_code(context, code):
    if getattr(context, "response", None) is None:
        raise AssertionError("No response found. Did you send the request?")
    actual = context.response.status_code
    if actual != code:
        body_preview = (context.response.text or "")[:500]
        raise AssertionError(
            f"Expected status code {code} but got {actual}\n"
            f"Body preview (first 500 chars):\n{body_preview}"
        )


@then("the response should be valid JSON")
def step_then_response_valid_json(context):
    _require_response_json(context)


@then('the response JSON at "{path}" should exist')
def step_then_json_path_exists(context, path):
    data = _require_response_json(context)
    _ = _get_json_at_path(data, path)  # will raise AssertionError if missing


@then('the response JSON at "{path}" should equal:')
def step_then_json_path_equals(context, path):
    data = _require_response_json(context)
    actual = _get_json_at_path(data, path)

    expected = _parse_json_docstring(context, purpose=f'expected JSON value for path "{path}"')

    if actual != expected:
        raise AssertionError(
            f'JSON mismatch at path "{path}"\n'
            f"Expected: {json.dumps(expected, indent=2, ensure_ascii=False)}\n"
            f"Actual:   {json.dumps(actual, indent=2, ensure_ascii=False)}"
        )
