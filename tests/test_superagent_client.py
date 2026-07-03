from app.superagent_client import trim_superagent_result


def test_trim_superagent_result_strips_heavy_keys():
    raw = {
        "output": {"intent_plan": [], "files": []},
        "context": {"a": 1},
        "agent_outputs": {"huge": {"x": "y" * 10000}},
        "shared_state": {"dup": True},
        "metadata": {
            "execution_id": "exec-1",
            "workflow_id": "wf",
            "lifecycle_state": "COMPLETED",
            "visited_nodes": ["n1"],
            "total_duration": 1.5,
            "node_durations": {"n1": 1.0},
        },
        "errors": [],
        "warnings": [],
    }
    out = trim_superagent_result(raw)
    d = out.model_dump()
    assert "agent_outputs" not in d
    assert d["output"] == {"intent_plan": [], "files": []}
    assert d["metadata"]["execution_id"] == "exec-1"
    assert d["metadata"]["visited_nodes"] == ["n1"]


def test_trim_superagent_result_promotes_qa_reuse_summary_from_context():
    raw = {
        "output": {"files": []},
        "context": {"qa_reuse_summary": {"reused": 3, "new": 1, "coverage_sufficient": False}},
        "metadata": None,
        "errors": [],
        "warnings": [],
    }
    out = trim_superagent_result(raw)
    d = out.model_dump()
    assert d["output"]["qa_reuse_summary"]["reused"] == 3
    assert d["output"]["qa_reuse_summary"]["new"] == 1


def test_trim_superagent_result_keeps_output_qa_reuse_summary_over_context():
    raw = {
        "output": {"files": [], "qa_reuse_summary": {"reused": 10, "new": 0}},
        "context": {"qa_reuse_summary": {"reused": 0, "new": 99}},
        "metadata": None,
        "errors": [],
        "warnings": [],
    }
    out = trim_superagent_result(raw)
    assert out.model_dump()["output"]["qa_reuse_summary"]["reused"] == 10
