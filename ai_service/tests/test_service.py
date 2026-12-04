"""Exercise the public HTTP boundary with the repository's real replay data."""

import io
import json
import logging
from contextlib import redirect_stderr
from dataclasses import asdict, replace
from datetime import datetime
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from ai import engine
from ai_service.main import app
from examples.run_ai_engine import BASE_REPLAY, load_demo_snapshot, prepare_demo

RUN = "/intelligence/run"


def request_body(snapshot, *, replay_at=BASE_REPLAY, previous=None):
    records = asdict(replace(snapshot, generated_history=None))
    records.pop("generated_history")
    timeline_id = records.pop("timeline_id")
    for metric in records["metrics"]:
        metric.pop("anchor_cutoff_at")
    for landmark in records["landmarks"]:
        landmark["aliases"] = landmark["aliases"].split("|")
    return json.loads(json.dumps({
        "timeline_id": timeline_id, "replay_at": replay_at, "snapshot": records,
        "previous_assessments": previous,
    }, default=datetime.isoformat))


def semantic(result):
    assert result["processing_time_ms"] >= 0
    assert set(result["stage_timings_ms"]) == set(engine.STAGES)
    assert all(duration >= 0 for duration in result["stage_timings_ms"].values())
    return {key: value for key, value in result.items() if key not in {"processing_time_ms", "stage_timings_ms"}}


@pytest.fixture
def event_log():
    return io.StringIO()


@pytest.fixture
def client(monkeypatch, event_log):
    monkeypatch.delenv("AI_SERVICE_ENABLE_FAILURE_SIMULATION", raising=False)
    with redirect_stderr(event_log), TestClient(app) as client:
        yield client


def test_health(client):
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "engine_policy_version": engine.POLICY_VERSION}
    assert response.headers["X-Request-ID"]


@pytest.mark.parametrize("scenarios", [(), ("B", "C"), ("C", "B")])
def test_full_engine_response_parity(client, scenarios):
    snapshot, previous = prepare_demo(scenarios, BASE_REPLAY, "stage1-tests")
    body = request_body(snapshot, previous=previous)
    response = client.post(RUN, json=body)
    assert response.status_code == 200, response.json()
    actual = response.json()
    expected = engine.run_intelligence(snapshot, BASE_REPLAY, previous)
    assert semantic(actual) == semantic(expected)
    assert actual["dataset_counts"]["generated_metric_records"] == 224
    assert actual["generated_history_provenance"]["input_sha256"] == snapshot.generated_history.provenance["input_sha256"]
    body["previous_assessments"] = actual["next_assessments"]
    assert semantic(client.post(RUN, json=body).json()) == semantic(actual)


def test_supplied_snapshot_and_nullable_measurement_reach_engine(client):
    snapshot = load_demo_snapshot(("B", "C"))
    # Replace real observations with a caller-supplied set. Keep C's separate
    # feed changes and use a non-UTC offset to exercise instant preservation.
    metric = snapshot.metrics[-1]
    edited = replace(snapshot, metrics=(replace(metric, inflow_kl=None, night_flow_kl_h=3.5),),
                     citizen_reports=None, crews=(), critical_sites=None, work_orders=None)
    body = request_body(edited)
    body["snapshot"]["metrics"][0]["ts"] = "2025-12-02T00:00:00+06:00"
    edited = replace(edited, metrics=(replace(edited.metrics[0], ts=BASE_REPLAY),))
    with patch.object(engine, "run_intelligence", wraps=engine.run_intelligence) as call:
        response = client.post(RUN, json=body)
    assert response.status_code == 200, response.json()
    supplied = call.call_args.args[0]
    assert supplied.metrics == edited.metrics
    assert supplied.sensor_updates == edited.sensor_updates
    assert supplied.crews == () and supplied.citizen_reports is None
    assert semantic(response.json()) == semantic(engine.run_intelligence(edited, BASE_REPLAY))


def test_filters_evaluation_labels_before_engine_call(client):
    snapshot, previous = prepare_demo(("B", "C"), BASE_REPLAY, "label-test")
    body = request_body(snapshot, previous=previous)
    for metric in body["snapshot"]["metrics"]:
        metric["ground_truth_tag"] = "offline-only"
    checkpoint = next(iter(body["previous_assessments"]["by_dma"].values()))
    checkpoint["groundTruthTag"] = "also-offline"
    with patch.object(engine, "run_intelligence", wraps=engine.run_intelligence) as call:
        response = client.post(RUN, json=body)
    assert response.status_code == 200, response.json()
    assert call.call_args.args[2] == previous
    assert all(not hasattr(metric, "ground_truth_tag") for metric in call.call_args.args[0].metrics)
    assert semantic(response.json()) == semantic(engine.run_intelligence(snapshot, BASE_REPLAY, previous))


@pytest.mark.parametrize("change", [
    {"replay_at": "2025-12-01T18:00:00"},
    {"replay_at": 1764612000},
    {"replay_at": "2025-12-01T18:00:00.1234567Z"},
    {"timeline_id": "  "},
    {"snapshot": {"dma_master": []}},
    {"scenarios": ["B", "C"]},
    {"private-input-key": "private-input-value"},
])
def test_bad_requests_are_safe(client, change):
    body = request_body(load_demo_snapshot())
    body.update(change)
    response = client.post(RUN, json=body)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_snapshot"
    assert response.json()["error"]["request_id"] == response.headers["X-Request-ID"]
    assert "private-input" not in response.text


@pytest.mark.parametrize(("collection", "field", "value", "issue"), [
    ("metrics", "dma_id", "DMA-UNKNOWN", "unknown_dma"),
    ("metrics", "available_at", "2025-01-01T00:00:00Z", "invalid_record"),
    ("pressure_events", "ts_end", "2025-01-01T00:00:00Z", "invalid_record"),
    ("sensor_updates", "effective_at", "2025-01-01T00:00:00Z", "invalid_record"),
])
def test_invalid_record_is_a_request_error(client, collection, field, value, issue):
    body = request_body(load_demo_snapshot(("C",)))
    body["snapshot"][collection][0][field] = value
    with patch.object(engine, "run_intelligence") as call:
        response = client.post(RUN, json=body)
    call.assert_not_called()
    assert response.status_code == 422
    assert response.json()["error"]["issues"] == [
        {"location": ["body", "snapshot", collection, 0], "code": issue},
    ]


def test_malformed_json_uses_safe_error_envelope(client):
    response = client.post(RUN, content='{"private-input":', headers={"Content-Type": "application/json"})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_snapshot"
    assert "private-input" not in response.text


def test_existing_role_failure_patch_and_structured_logs(client, event_log):
    snapshot = load_demo_snapshot()
    with patch.object(engine, "assess_complaints", side_effect=RuntimeError("private raw report")):
        response = client.post(RUN, json=request_body(snapshot))
    assert response.status_code == 200
    result = response.json()
    assert result["engine_status"] == "degraded"
    assert len(result["ranked_queue"]) == 8
    assert result["failed_roles"] == [{
        "role": "citizen", "dma_id": None, "code": "citizen_execution_failed", "error_type": "RuntimeError",
    }]
    logs = [json.loads(line) for line in event_log.getvalue().splitlines()]
    failure = next(event for event in logs if event["event"] == "ai_stage_failure")
    assert failure["request_id"] == response.headers["X-Request-ID"]
    assert "private raw report" not in json.dumps(logs)
    assert logging.getLevelName(failure["level"]) == logging.WARNING


def test_failure_simulation_defaults_off(client):
    body = request_body(load_demo_snapshot()) | {"simulate_failed_stages": ["fusion"]}
    response = client.post(RUN, json=body)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "failure_simulation_disabled"


@pytest.mark.parametrize("stage", ["citizen", "fusion", "ranking", "crew"])
def test_failure_simulation_is_request_scoped(monkeypatch, stage):
    monkeypatch.setenv("AI_SERVICE_ENABLE_FAILURE_SIMULATION", "1")
    snapshot = load_demo_snapshot()
    body = request_body(snapshot)
    with TestClient(app) as client:
        response = client.post(RUN, json=body | {"simulate_failed_stages": [stage]})
        normal = client.post(RUN, json=body)
    assert response.status_code == normal.status_code == 200
    expected = engine.run_intelligence(
        snapshot, BASE_REPLAY, config=engine.EngineConfig(simulated_failed_stages=frozenset({stage})),
    )
    actual = response.json()
    assert semantic(actual) == semantic(expected)
    assert actual["engine_status"] == "degraded"
    assert {record["role"] for record in actual["failed_roles"]} == {stage}
    assert len(actual["ranked_queue"]) == (0 if stage == "ranking" else 8)
    assert normal.json()["failed_roles"] == []


def test_unexpected_error_is_redacted(client, event_log):
    with patch.object(engine, "run_intelligence", side_effect=RuntimeError("private database value")):
        response = client.post(RUN, json=request_body(load_demo_snapshot()))
    assert response.status_code == 500
    assert response.json() == {
        "error": {"code": "intelligence_service_error", "request_id": response.headers["X-Request-ID"]},
    }
    logs = event_log.getvalue()
    assert "private database value" not in logs
    assert "http_request_failed" in logs
