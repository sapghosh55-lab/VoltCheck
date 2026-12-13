"""FastAPI application entry point for the Used EV Battery Health & Range Estimator."""

from __future__ import annotations

import logging
import time
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api.v1.route_check import router as route_check_router
from app.api.v1.routes import health_router, v1_router
from app.api.v1.telemetry import router as telemetry_router
from app.api.v1.weather import router as weather_router
from app.core.config import get_settings
from app.core.logging_config import configure_logging
from app.ml.predictor import get_predictor

settings = get_settings()
configure_logging("INFO")
logger = logging.getLogger("app.api")


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    """Preload trained LightGBM + SHAP (or portable JSON) artifacts once at startup."""
    try:
        predictor = get_predictor()
        logger.info(
            "Loaded ML predictor artifacts (version=%s, mode=%s, path=%s)",
            predictor.model_version,
            predictor.backend_mode,
            predictor.artifact_path,
        )
    except Exception:
        logger.exception("Failed to initialize ML predictor during lifespan startup")
        raise
    yield


app = FastAPI(
    title=settings.app_name,
    version="0.1.0",
    docs_url="/docs",
    redoc_url="/redoc",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def structured_request_logging(
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    """Attach a correlation request_id, measure latency, and emit structured access logs."""
    request_id = request.headers.get("X-Request-ID") or str(uuid.uuid4())
    request.state.request_id = request_id
    start_ns = time.perf_counter_ns()

    response = await call_next(request)

    duration_ms = round((time.perf_counter_ns() - start_ns) / 1_000_000.0, 2)
    response.headers["X-Request-ID"] = request_id
    response.headers["X-Process-Time-Ms"] = str(duration_ms)

    logger.info(
        "HTTP request completed",
        extra={
            "request_id": request_id,
            "method": request.method,
            "path": request.url.path,
            "status_code": response.status_code,
            "duration_ms": duration_ms,
            "client_ip": request.client.host if request.client else None,
        },
    )
    return response


def _get_request_id(request: Request) -> str:
    return str(getattr(request.state, "request_id", "unknown"))


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    """Return consistent JSON payload for Pydantic / FastAPI 422 validation errors."""
    request_id = _get_request_id(request)
    logger.warning(
        "Validation error on %s %s: %s",
        request.method,
        request.url.path,
        exc.errors(),
        extra={"request_id": request_id, "method": request.method, "path": request.url.path},
    )
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        content={
            "error": "validation_error",
            "detail": exc.errors(),
            "request_id": request_id,
        },
    )


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(
    request: Request, exc: StarletteHTTPException
) -> JSONResponse:
    """Return consistent JSON payload for explicit HTTP exceptions."""
    request_id = _get_request_id(request)
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "error": "http_error",
            "detail": exc.detail,
            "request_id": request_id,
        },
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """Log unhandled exceptions safely and return a generic 500 error body."""
    request_id = _get_request_id(request)
    logger.exception(
        "Unhandled server exception on %s %s: %s",
        request.method,
        request.url.path,
        exc,
        extra={"request_id": request_id, "method": request.method, "path": request.url.path},
    )
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={
            "error": "internal_server_error",
            "detail": "An unexpected internal error occurred.",
            "request_id": request_id,
        },
    )


app.include_router(health_router)
app.include_router(v1_router)
app.include_router(weather_router)
app.include_router(telemetry_router)
app.include_router(route_check_router)
