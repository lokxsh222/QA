from app.gherkin_from_db import build_materialize_files, row_materializable


def test_row_materializable_requires_method_endpoint():
    assert row_materializable({})[0] is False
    assert row_materializable({"method": "GET", "endpoint": ""})[0] is False
    assert row_materializable({"method": "", "endpoint": "/a"})[0] is False
    assert row_materializable({"method": "GET", "endpoint": "/a"})[0] is True


def test_build_materialize_files_emits_behave_steps():
    rows = [
        {
            "oid": "1",
            "name": "Health check",
            "method": "GET",
            "endpoint": "/v1/health",
            "expected_status": 200,
            "payloads": {},
            "assertions": [],
        },
        {
            "oid": "2",
            "name": "Create item",
            "method": "POST",
            "endpoint": "/v1/items",
            "expected_status": 201,
            "payloads": {"name": "x"},
            "assertions": ["the response should be valid JSON"],
        },
    ]
    files, warnings = build_materialize_files(
        session_id="sess-a",
        story_id="STORY-1",
        issue_key="PROJ-99",
        rows=rows,
    )
    assert not warnings
    assert len(files) == 1
    assert files[0]["path"].endswith(".feature")
    content = files[0]["content"]
    assert "Feature:" in content
    assert "Scenario: Health check" in content
    assert 'Given the request method is "GET"' in content
    assert 'Given the request endpoint is "/v1/health"' in content
    assert "When the request is sent" in content
    assert "Then the response status code should be 200" in content
    assert "Scenario: Create item" in content
    assert "Given the request JSON body is:" in content
    assert '"name"' in content and "x" in content
    assert "Then the response status code should be 201" in content
    assert "Then the response should be valid JSON" in content


def test_build_materialize_files_skips_unusable_rows():
    rows = [{"oid": "1", "name": "bad", "method": "", "endpoint": "/x"}]
    files, warnings = build_materialize_files(
        session_id="s",
        story_id="st",
        issue_key="K-1",
        rows=rows,
    )
    assert files == []
    assert warnings
