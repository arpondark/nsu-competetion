"""FastAPI entry point for the backend-owned intelligence snapshot."""

import json
import logging
import os
from contextlib import asynccontextmanager
from contextvars import ContextVar
from pathlib import Path
from time import perf_counter
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from ai import engine
from ai_service.requests import RunRequest, SnapshotError, adapt_snapshot

HISTORY_PATH = Path(__file__).resolve().parents[1] / "ai" / "history" / "generated_history.json"
LOGGER = logging.getLogger("ai_service")
REQUEST_ID: ContextVar[str | None] = ContextVar("request_id", default=None)


class ErrorIssue(BaseModel):
    code: str
    location: list[str | int] | None = None


class ErrorDetail(BaseModel):
    code: str
    request_id: str
    issues: list[ErrorIssue] | None = None


class ErrorEnvelope(BaseModel):
    error: ErrorDetail


class EventFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        return json.dumps({
            "service": "ai_service",
            "level": record.levelname,
            "request_id": REQUEST_ID.get(),
            **record.engine_event,
        })


def log_event(level: int, event: str, **fields: object) -> None:
    LOGGER.log(level, event, extra={"engine_event": {"event": event, **fields}})


@asynccontextmanager
async def lifespan(app: FastAPI):
    handler = logging.StreamHandler()
    handler.setFormatter(EventFormatter())
    loggers = (LOGGER, engine.LOGGER)
    previous = [(logger.level, logger.propagate) for logger in loggers]
    for logger in loggers:
        logger.addHandler(handler)
        logger.setLevel(logging.INFO)
        logger.propagate = False
    try:
        try:
            bundle = json.loads(HISTORY_PATH.read_text(encoding="utf-8"))
            app.state.history = engine.GeneratedHistory.from_bundle(bundle)
        except (OSError, ValueError, KeyError, TypeError, OverflowError):
            log_event(logging.ERROR, "generated_history_load_failed")
            raise RuntimeError("Bundled generated history is unavailable.") from None
        app.state.failure_simulation = os.getenv("AI_SERVICE_ENABLE_FAILURE_SIMULATION") == "1"
        yield
    finally:
        for logger, (level, propagate) in zip(loggers, previous):
            logger.removeHandler(handler)
            logger.setLevel(level)
            logger.propagate = propagate
        handler.close()


app = FastAPI(title="NeuraHack Intelligence Service", version="1.0.0", lifespan=lifespan)


def error_response(status: int, code: str, **fields: object) -> JSONResponse:
    return JSONResponse(
        {"error": {"code": code, "request_id": REQUEST_ID.get(), **fields}},
        status_code=status,
    )


@app.middleware("http")
async def request_events(request: Request, call_next):
    request_id = uuid4().hex
    token = REQUEST_ID.set(request_id)
    start = perf_counter()
    try:
        try:
            response = await call_next(request)
        except Exception as error:
            log_event(logging.ERROR, "http_request_failed", error_type=type(error).__name__)
            response = error_response(500, "intelligence_service_error")
        response.headers["X-Request-ID"] = request_id
        route = request.scope.get("route")
        log_event(logging.INFO, "http_request_complete", route=getattr(route, "path", None),
                  status=response.status_code, duration_ms=round((perf_counter() - start) * 1000, 4))
        return response
    finally:
        REQUEST_ID.reset(token)


@app.exception_handler(RequestValidationError)
async def invalid_request(_request: Request, exc: RequestValidationError):
    # Inputs, error messages and model locations may contain submitted text or
    # arbitrary JSON keys. Keep only framework-defined error codes in this path.
    issues = [{"code": code} for code in sorted({error["type"] for error in exc.errors()})]
    return error_response(422, "invalid_snapshot", issues=issues)


@app.get("/health")
def health():
    return {"status": "ok", "engine_policy_version": engine.POLICY_VERSION}


@app.post(
    "/intelligence/run",
    response_description="Complete engine result, including degraded runs.",
    responses={
        422: {"model": ErrorEnvelope, "description": "Invalid snapshot or failure simulation disabled."},
        500: {"model": ErrorEnvelope, "description": "Unexpected intelligence service error."},
    },
)
def run_intelligence(payload: RunRequest, request: Request):
    if payload.simulate_failed_stages and not request.app.state.failure_simulation:
        return error_response(422, "failure_simulation_disabled")
    try:
        snapshot = adapt_snapshot(payload, request.app.state.history)
    except SnapshotError as error:
        return error_response(422, "invalid_snapshot", issues=[error.issue])
    config = None
    if payload.simulate_failed_stages:
        config = engine.EngineConfig(simulated_failed_stages=frozenset(payload.simulate_failed_stages))
    result = engine.run_intelligence(snapshot, payload.replay_at, payload.previous_assessments, config)
    return JSONResponse(result)
