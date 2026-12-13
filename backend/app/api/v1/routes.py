"""API v1 and health routes for Used EV Battery Health & Real-World Range Estimator."""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter, HTTPException, status

from app.core.config import get_settings
from app.core.presets import EVPreset, list_ev_presets
from app.ml.predictor import evaluate_battery, get_predictor
from app.schemas.battery import (
    CohortBenchmarksResponse,
    CompareListingResult,
    CompareRequest,
    CompareResponse,
    EvaluationRequest,
    EvaluationResponse,
    HealthResponse,
)

COHORT_BENCHMARKS_PATH = (
    Path(__file__).resolve().parents[2] / "ml" / "artifacts" / "cohort_percentiles.json"
)

health_router = APIRouter(tags=["system"])
v1_router = APIRouter(prefix="/api/v1")

RATING_PRIORITY: dict[str, int] = {
    "Buy": 3,
    "Negotiate": 2,
    "Walk Away": 1,
}


@health_router.get("/health", response_model=HealthResponse)
def health_check() -> HealthResponse:
    """Return API health status, loaded model version, and artifact readiness."""
    settings = get_settings()
    try:
        predictor = get_predictor()
        return HealthResponse(
            status="ok",
            environment=settings.app_env,
            model_version=predictor.model_version,
            artifact_loaded=predictor.artifact_path.exists(),
            artifact_path=str(predictor.artifact_path.name),
        )
    except Exception:
        return HealthResponse(
            status="degraded",
            environment=settings.app_env,
            model_version="unavailable",
            artifact_loaded=False,
            artifact_path=settings.model_artifact_path,
        )


@lru_cache(maxsize=1)
def _load_cohort_benchmarks() -> CohortBenchmarksResponse:
    if not COHORT_BENCHMARKS_PATH.exists():
        raise FileNotFoundError(
            f"Cohort percentiles artifact missing at '{COHORT_BENCHMARKS_PATH}'."
        )
    raw = json.loads(COHORT_BENCHMARKS_PATH.read_text(encoding="utf-8"))
    return CohortBenchmarksResponse.model_validate(raw)


@v1_router.get("/benchmarks", response_model=CohortBenchmarksResponse, tags=["benchmarks"])
def get_cohort_benchmarks() -> CohortBenchmarksResponse:
    """Return peer cohort SoH percentile curves (p10-p90) across 0-250k km mileage brackets."""
    try:
        return _load_cohort_benchmarks()
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc


@v1_router.get("/presets", response_model=list[EVPreset], tags=["presets"])
def get_presets() -> list[EVPreset]:
    """Return all pre-configured reference EV models formatted using `VehicleSpecs`."""
    return list_ev_presets()


@v1_router.get("/vehicles", response_model=list[EVPreset], include_in_schema=False)
def get_vehicles_alias() -> list[EVPreset]:
    """Backwards-compatible alias for `/api/v1/presets`."""
    return list_ev_presets()


@v1_router.post("/evaluate", response_model=EvaluationResponse, tags=["evaluation"])
def evaluate_vehicle_battery(payload: EvaluationRequest) -> EvaluationResponse:
    """Validate an EvaluationRequest with `VehicleSpecs` and return SoH, SHAP, range, 5-yr forecast, and verdict."""
    return evaluate_battery(request=payload)


@v1_router.post("/compare", response_model=CompareResponse, tags=["comparison"])
def compare_ev_listings(payload: CompareRequest) -> CompareResponse:
    """Evaluate and compare up to 3 used EV listings side-by-side."""
    comparisons: list[CompareListingResult] = []

    for idx, listing in enumerate(payload.listings):
        eval_request = EvaluationRequest(
            vehicle_specs=listing.vehicle_specs,
            vehicle_age_years=listing.vehicle_age_years,
            odometer_km=listing.odometer_km,
            dc_fast_charge_pct=listing.dc_fast_charge_pct,
            avg_charge_limit_pct=listing.avg_charge_limit_pct,
            climate_zone=listing.climate_zone,
            avg_ambient_temp_c=listing.avg_ambient_temp_c,
            asking_price=listing.asking_price,
        )
        evaluation = evaluate_battery(request=eval_request)
        specs = listing.vehicle_specs
        label = listing.listing_label or f"Listing {idx + 1}: {specs.name}"
        comparisons.append(
            CompareListingResult(
                listing_index=idx,
                listing_label=label,
                vehicle_name=specs.name,
                chemistry=specs.chemistry,
                nominal_kwh=specs.nominal_kwh,
                asking_price=listing.asking_price,
                evaluation=evaluation,
            )
        )

    best_item = max(
        comparisons,
        key=lambda item: (
            RATING_PRIORITY[item.evaluation.buyer_verdict.rating],
            item.evaluation.predicted_soh_pct,
            item.evaluation.real_world_range_km["combined"],
        ),
    )

    best_eval = best_item.evaluation
    summary = (
        f"Recommended: {best_item.listing_label} ({best_eval.buyer_verdict.rating}) with "
        f"{best_eval.predicted_soh_pct:.1f}% predicted SoH and "
        f"{best_eval.real_world_range_km['combined']:.0f} km combined real-world range."
    )

    return CompareResponse(
        comparisons=comparisons,
        recommended_index=best_item.listing_index,
        comparison_summary=summary,
    )
