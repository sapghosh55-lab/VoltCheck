"""Reproducible training pipeline for EV Battery SoH LightGBM + quantile + SHAP models."""

from __future__ import annotations

import gzip
import json
import logging
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Final

# Ensure `/backend` is on sys.path when executed directly as `python backend/app/ml/train.py`
_BACKEND_ROOT = Path(__file__).resolve().parents[2]
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))

import joblib
import numpy as np
import pandas as pd
import shap
from lightgbm import LGBMRegressor
from sklearn.metrics import mean_absolute_error, r2_score, root_mean_squared_error
from sklearn.model_selection import KFold

from app.ml.dataset_builder import (
    DEFAULT_DATA_DIR,
    FEATURE_COLUMNS,
    TARGET_COLUMN,
    generate_synthetic_ev_dataset,
)

logger = logging.getLogger(__name__)

DEFAULT_ARTIFACTS_DIR: Final[Path] = Path(__file__).resolve().parent / "artifacts"
DEFAULT_BUNDLE_PATH: Final[Path] = DEFAULT_ARTIFACTS_DIR / "soh_model.joblib"
DEFAULT_PORTABLE_PATH: Final[Path] = DEFAULT_ARTIFACTS_DIR / "soh_portable_model.json.gz"
DEFAULT_METRICS_PATH: Final[Path] = DEFAULT_ARTIFACTS_DIR / "metrics.json"

RANDOM_STATE: Final[int] = 42
N_FOLDS: Final[int] = 5
N_SYNTHETIC_SAMPLES: Final[int] = 15_000


def _build_point_estimator(random_state: int = RANDOM_STATE) -> LGBMRegressor:
    return LGBMRegressor(
        objective="regression",
        n_estimators=450,
        learning_rate=0.045,
        num_leaves=31,
        subsample=0.85,
        colsample_bytree=0.9,
        min_child_samples=25,
        random_state=random_state,
        n_jobs=-1,
        verbose=-1,
    )


def _build_quantile_estimator(alpha: float, random_state: int = RANDOM_STATE) -> LGBMRegressor:
    return LGBMRegressor(
        objective="quantile",
        alpha=alpha,
        n_estimators=400,
        learning_rate=0.045,
        num_leaves=31,
        subsample=0.85,
        colsample_bytree=0.9,
        min_child_samples=30,
        random_state=random_state,
        n_jobs=-1,
        verbose=-1,
    )


def train_soh_pipeline(
    *,
    n_samples: int = N_SYNTHETIC_SAMPLES,
    data_dir: Path | None = None,
    artifacts_dir: Path | None = None,
    random_state: int = RANDOM_STATE,
) -> dict[str, Any]:
    """
    Train LightGBM point + quantile (alpha=0.1, 0.9) regressors with 5-fold CV,
    compute calibrated 80% conformal prediction interval adjustment, build a
    shap.TreeExplainer, and persist artifacts + metrics.json.
    """
    target_artifacts_dir = artifacts_dir or DEFAULT_ARTIFACTS_DIR
    target_artifacts_dir.mkdir(parents=True, exist_ok=True)
    bundle_path = target_artifacts_dir / "soh_model.joblib"
    metrics_path = target_artifacts_dir / "metrics.json"

    df, calibration_profile = generate_synthetic_ev_dataset(
        n_samples=n_samples,
        random_state=random_state,
        data_dir=data_dir or DEFAULT_DATA_DIR,
    )

    X = df[FEATURE_COLUMNS].copy()
    y = df[TARGET_COLUMN].to_numpy(dtype=np.float64)

    kf = KFold(n_splits=N_FOLDS, shuffle=True, random_state=random_state)

    oof_point = np.zeros(len(df), dtype=np.float64)
    oof_low = np.zeros(len(df), dtype=np.float64)
    oof_high = np.zeros(len(df), dtype=np.float64)
    fold_metrics: list[dict[str, float]] = []

    for fold_idx, (train_idx, val_idx) in enumerate(kf.split(X), start=1):
        X_train, X_val = X.iloc[train_idx], X.iloc[val_idx]
        y_train, y_val = y[train_idx], y[val_idx]

        point_cv = _build_point_estimator(random_state=random_state + fold_idx)
        low_cv = _build_quantile_estimator(alpha=0.1, random_state=random_state + fold_idx)
        high_cv = _build_quantile_estimator(alpha=0.9, random_state=random_state + fold_idx)

        point_cv.fit(X_train, y_train)
        low_cv.fit(X_train, y_train)
        high_cv.fit(X_train, y_train)

        val_pred = point_cv.predict(X_val)
        val_low = low_cv.predict(X_val)
        val_high = high_cv.predict(X_val)

        oof_point[val_idx] = val_pred
        oof_low[val_idx] = val_low
        oof_high[val_idx] = val_high

        fold_metrics.append(
            {
                "fold": fold_idx,
                "mae": round(float(mean_absolute_error(y_val, val_pred)), 4),
                "rmse": round(float(root_mean_squared_error(y_val, val_pred)), 4),
                "r2": round(float(r2_score(y_val, val_pred)), 4),
            }
        )

    cv_mae = float(mean_absolute_error(y, oof_point))
    cv_rmse = float(root_mean_squared_error(y, oof_point))
    cv_r2 = float(r2_score(y, oof_point))

    # Conformalized Quantile Regression (CQR) margin for calibrated 80% coverage
    raw_low_ordered = np.minimum(oof_low, oof_high)
    raw_high_ordered = np.maximum(oof_low, oof_high)
    raw_coverage = float(np.mean((y >= raw_low_ordered) & (y <= raw_high_ordered)))

    conformity_scores = np.maximum(raw_low_ordered - y, y - raw_high_ordered)
    n_val = len(conformity_scores)
    q_level = min(1.0, (0.80 * (n_val + 1)) / n_val)
    cqr_margin = float(np.quantile(conformity_scores, q_level))

    cal_low = np.clip(raw_low_ordered - cqr_margin, 0.0, 100.0)
    cal_high = np.clip(raw_high_ordered + cqr_margin, 0.0, 100.0)
    calibrated_coverage = float(np.mean((y >= cal_low) & (y <= cal_high)))

    # Fit final production models on the full dataset
    point_model = _build_point_estimator(random_state=random_state)
    quantile_low_model = _build_quantile_estimator(alpha=0.1, random_state=random_state)
    quantile_high_model = _build_quantile_estimator(alpha=0.9, random_state=random_state)

    point_model.fit(X, y)
    quantile_low_model.fit(X, y)
    quantile_high_model.fit(X, y)

    explainer = shap.TreeExplainer(point_model)

    bundle = {
        "model_version": "1.0.0",
        "trained_at_utc": datetime.now(timezone.utc).isoformat(),
        "feature_names": list(FEATURE_COLUMNS),
        "point_model": point_model,
        "quantile_low_model": quantile_low_model,
        "quantile_high_model": quantile_high_model,
        "explainer": explainer,
        "cqr_margin": round(cqr_margin, 4),
        "calibration_profile": {
            "source_csv": calibration_profile.source_csv,
            "num_cycles_observed": calibration_profile.num_cycles_observed,
            "cycle_fade_scale": calibration_profile.cycle_fade_scale,
            "thermal_accel_scale": calibration_profile.thermal_accel_scale,
        },
    }
    joblib.dump(bundle, bundle_path, compress=3)

    portable_path = target_artifacts_dir / "soh_portable_model.json.gz"
    _export_portable_json_model(
        point_model=point_model,
        quantile_low_model=quantile_low_model,
        quantile_high_model=quantile_high_model,
        cqr_margin=cqr_margin,
        model_version=bundle["model_version"],
        output_path=portable_path,
    )

    metrics_payload = {
        "model_type": "LightGBM",
        "n_samples": int(len(df)),
        "n_folds": N_FOLDS,
        "features": list(FEATURE_COLUMNS),
        "cv_metrics": {
            "mae": round(cv_mae, 4),
            "rmse": round(cv_rmse, 4),
            "r2": round(cv_r2, 4),
        },
        "prediction_interval_80pct": {
            "raw_coverage": round(raw_coverage, 4),
            "calibrated_coverage": round(calibrated_coverage, 4),
            "cqr_margin_pct": round(cqr_margin, 4),
        },
        "fold_metrics": fold_metrics,
        "nasa_calibration": bundle["calibration_profile"],
        "trained_at_utc": bundle["trained_at_utc"],
    }
    metrics_path.write_text(json.dumps(metrics_payload, indent=2), encoding="utf-8")

    cohort_path = target_artifacts_dir / "cohort_percentiles.json"
    cohort_payload = _compute_cohort_percentiles(df)
    cohort_path.write_text(json.dumps(cohort_payload, indent=2), encoding="utf-8")

    frontend_edge_path = _BACKEND_ROOT.parent / "frontend" / "src" / "lib" / "edgeFallbackModel.ts"
    if frontend_edge_path.parent.exists():
        _export_edge_ts_model(
            X=X,
            y=y,
            cqr_margin=cqr_margin,
            cohort_payload=cohort_payload,
            output_path=frontend_edge_path,
            random_state=random_state,
        )

    logger.info(
        "Trained LightGBM SoH pipeline (MAE=%.4f, RMSE=%.4f, R2=%.4f, PI80=%.2f%%) -> %s",
        cv_mae,
        cv_rmse,
        cv_r2,
        calibrated_coverage * 100.0,
        bundle_path,
    )
    return metrics_payload


def _compute_cohort_percentiles(df: pd.DataFrame) -> dict[str, Any]:
    """Compute 10th, 25th, 50th, 75th, and 90th SoH percentiles from 0 to 250k km (10k steps)."""
    brackets_km = list(range(0, 260_000, 10_000))
    curves: dict[str, list[dict[str, float | int]]] = {}

    for chem_label, is_lfp_val in (("LFP", 1.0), ("NMC", 0.0)):
        chem_df = df[df["is_lfp_chemistry"] == is_lfp_val]
        rows: list[dict[str, float | int]] = []
        for km in brackets_km:
            half_win = 6_000.0
            window_df = chem_df[
                (chem_df["odometer_km"] >= max(0.0, km - half_win))
                & (chem_df["odometer_km"] <= km + half_win)
            ]
            # Widen window symmetrically for sparse ultra-high mileage brackets
            if len(window_df) < 30:
                window_df = chem_df[
                    (chem_df["odometer_km"] >= max(0.0, km - 20_000.0))
                    & (chem_df["odometer_km"] <= km + 20_000.0)
                ]
            if len(window_df) == 0:
                window_df = chem_df.tail(50)

            vals = window_df[TARGET_COLUMN].to_numpy(dtype=np.float64)
            q10, q25, q50, q75, q90 = np.percentile(vals, [10, 25, 50, 75, 90])
            rows.append(
                {
                    "odometer_km": km,
                    "sample_count": int(len(vals)),
                    "p10": round(float(q10), 2),
                    "p25": round(float(q25), 2),
                    "p50": round(float(q50), 2),
                    "p75": round(float(q75), 2),
                    "p90": round(float(q90), 2),
                }
            )
        curves[chem_label] = rows

    return {
        "brackets_km": brackets_km,
        "step_km": 10_000,
        "curves": curves,
    }


def _flatten_lgb_tree(node: dict[str, Any], out: list[list[float | int] | float]) -> int:
    """Flatten a LightGBM tree dict into compact indexed nodes (`number` leaf or `[feat, thresh, l, r]`)."""
    idx = len(out)
    if "leaf_value" in node:
        out.append(round(float(node["leaf_value"]), 6))
        return idx

    out.append([])  # placeholder for internal split node
    left_idx = _flatten_lgb_tree(node["left_child"], out)
    right_idx = _flatten_lgb_tree(node["right_child"], out)
    out[idx] = [
        int(node["split_feature"]),
        round(float(node["threshold"]), 6),
        left_idx,
        right_idx,
    ]
    return idx


def _flatten_portable_tree(
    node: dict[str, Any],
    out: list[list[float | int]],
    *,
    include_expected: bool,
) -> tuple[int, float, float]:
    """
    Flatten a LightGBM tree dict into compact indexed lists.

    Leaf nodes are `[leaf_value]`. Split nodes are `[feat_idx, thresh, l_idx, r_idx]`
    or `[feat_idx, thresh, l_idx, r_idx, expected_node_value]` when `include_expected=True`.
    """
    idx = len(out)
    if "leaf_value" in node:
        val = float(node["leaf_value"])
        cnt = float(node.get("leaf_count", 1.0))
        out.append([round(val, 7)])
        return idx, val * cnt, cnt

    out.append([])
    left_idx, l_sum, l_cnt = _flatten_portable_tree(
        node["left_child"], out, include_expected=include_expected
    )
    right_idx, r_sum, r_cnt = _flatten_portable_tree(
        node["right_child"], out, include_expected=include_expected
    )
    tot_cnt = l_cnt + r_cnt
    tot_sum = l_sum + r_sum
    if include_expected:
        exp_val = tot_sum / tot_cnt if tot_cnt > 0.0 else 0.0
        out[idx] = [
            int(node["split_feature"]),
            round(float(node["threshold"]), 7),
            left_idx,
            right_idx,
            round(exp_val, 7),
        ]
    else:
        out[idx] = [
            int(node["split_feature"]),
            round(float(node["threshold"]), 7),
            left_idx,
            right_idx,
        ]
    return idx, tot_sum, tot_cnt


def _dump_portable_booster(booster: Any, *, include_expected: bool) -> list[list[list[float | int]]]:
    dump = booster.dump_model()
    trees: list[list[list[float | int]]] = []
    for tree in dump["tree_info"]:
        nodes: list[list[float | int]] = []
        _flatten_portable_tree(tree["tree_structure"], nodes, include_expected=include_expected)
        trees.append(nodes)
    return trees


def _export_portable_json_model(
    *,
    point_model: LGBMRegressor,
    quantile_low_model: LGBMRegressor,
    quantile_high_model: LGBMRegressor,
    cqr_margin: float,
    model_version: str,
    output_path: Path,
) -> None:
    """Export a zero-pickle, cross-platform gzipped JSON tree bundle for serverless inference."""
    payload = {
        "model_version": model_version,
        "feature_names": list(FEATURE_COLUMNS),
        "cqr_margin": round(float(cqr_margin), 4),
        "point_trees": _dump_portable_booster(point_model.booster_, include_expected=True),
        "quantile_low_trees": _dump_portable_booster(
            quantile_low_model.booster_, include_expected=False
        ),
        "quantile_high_trees": _dump_portable_booster(
            quantile_high_model.booster_, include_expected=False
        ),
    }
    encoded = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    output_path.write_bytes(gzip.compress(encoded, compresslevel=9))
    logger.info(
        "Exported portable JSON model (%.1f KB gz) -> %s",
        output_path.stat().st_size / 1024.0,
        output_path,
    )


def _export_edge_ts_model(
    *,
    X: pd.DataFrame,
    y: np.ndarray,
    cqr_margin: float,
    cohort_payload: dict[str, Any],
    output_path: Path,
    random_state: int,
) -> None:
    """Export a compact LightGBM tree ensemble to TypeScript for sub-2ms offline edge inference."""
    edge_model = LGBMRegressor(
        objective="regression",
        n_estimators=64,
        learning_rate=0.08,
        num_leaves=15,
        max_depth=5,
        subsample=0.9,
        colsample_bytree=0.95,
        min_child_samples=25,
        random_state=random_state,
        n_jobs=-1,
        verbose=-1,
    )
    edge_model.fit(X, y)

    dump = edge_model.booster_.dump_model()
    serialized_trees: list[list[list[float | int] | float]] = []
    for tree in dump["tree_info"]:
        nodes: list[list[float | int] | float] = []
        _flatten_lgb_tree(tree["tree_structure"], nodes)
        serialized_trees.append(nodes)

    trees_json = json.dumps(serialized_trees, separators=(",", ":"))
    cohort_json = json.dumps(cohort_payload, separators=(",", ":"))

    ts_source = f"""/* eslint-disable */
// Auto-generated by `backend/app/ml/train.py`. Do not edit manually.
// Compact 64-tree LightGBM surrogate for <2ms deterministic offline edge inference.

import type {{
  BuyerRating,
  DegradationForecastPoint,
  EvaluationRequest,
  EvaluationResponse,
  PackReplacementRisk,
  ShapDriver,
  VehicleSpecs,
}} from "@/types/battery";

type EdgeNode = number | [number, number, number, number];

const EDGE_TREES: EdgeNode[][] = {trees_json};

const CQR_HALF_BAND_BASE = {round(1.15 + cqr_margin, 3)};

export const EDGE_COHORT_BENCHMARKS = {cohort_json} as const;

const CLIMATE_SEVERITY: Record<string, number> = {{
  temperate: 0,
  cold: 1,
  hot_humid: 2,
  hot_arid: 3,
}};

function buildFeatureVector(
  req: EvaluationRequest,
  ageOverride?: number,
  odoOverride?: number,
  dcOverride?: number,
  limitOverride?: number
): number[] {{
  const specs: VehicleSpecs = req.vehicle_specs;
  const effWhPerKm =
    specs.efficiency_wh_per_km ?? (specs.nominal_kwh * 1000) / specs.rated_range_km;

  return [
    ageOverride ?? req.vehicle_age_years,
    odoOverride ?? req.odometer_km,
    dcOverride ?? req.dc_fast_charge_pct,
    limitOverride ?? req.avg_charge_limit_pct,
    req.avg_ambient_temp_c,
    CLIMATE_SEVERITY[req.climate_zone] ?? 0,
    specs.chemistry === "LFP" ? 1 : 0,
    specs.nominal_kwh,
    effWhPerKm / 10,
  ];
}}

function evalTree(nodes: EdgeNode[], features: number[]): number {{
  let idx = 0;
  while (true) {{
    const node = nodes[idx];
    if (typeof node === "number") return node;
    idx = features[node[0]] <= node[1] ? node[2] : node[3];
  }}
}}

export function predictEdgeSoh(features: number[], chemistry: string, ageYears: number): number {{
  let sum = 0;
  for (let i = 0; i < EDGE_TREES.length; i++) {{
    sum += evalTree(EDGE_TREES[i], features);
  }}
  if (chemistry === "NCA" && ageYears > 0) {{
    sum -= Math.min(1.5, ageYears * 0.15);
  }}
  return Number(Math.max(58.0, Math.min(100.0, sum)).toFixed(2));
}}

export function evaluateEdgeFallback(request: EvaluationRequest): EvaluationResponse {{
  const specs = request.vehicle_specs;
  const vec = buildFeatureVector(request);
  const predictedSoh = predictEdgeSoh(vec, specs.chemistry, request.vehicle_age_years);

  const halfBand = Number((CQR_HALF_BAND_BASE + request.vehicle_age_years * 0.08).toFixed(2));
  const ciLow = Number(Math.max(0, predictedSoh - halfBand).toFixed(2));
  const ciHigh = Number(Math.min(100, predictedSoh + halfBand).toFixed(2));
  const usableKwh = Number((specs.nominal_kwh * (predictedSoh / 100)).toFixed(2));

  const baseWhPerKm =
    specs.efficiency_wh_per_km ?? (specs.nominal_kwh * 1000) / specs.rated_range_km;
  const hvacBias: Record<string, number> = {{
    temperate: 0,
    hot_humid: 0.03,
    hot_arid: 0.02,
    cold: 0.025,
  }};
  let thermalPen = Math.abs(request.avg_ambient_temp_c - 21.5) * 0.0015;
  if (request.avg_ambient_temp_c > 24) thermalPen = (request.avg_ambient_temp_c - 24) * 0.0085;
  else if (request.avg_ambient_temp_c < 16) thermalPen = (16 - request.avg_ambient_temp_c) * 0.0115;
  const hvacPenalty = Math.min(0.45, thermalPen + (hvacBias[request.climate_zone] ?? 0));

  const sohDrop = Math.max(0, (100 - predictedSoh) / 100);
  const resStd = 1 + sohDrop * 0.28;
  const resHigh = 1 + sohDrop * 0.42;
  const usableWh = usableKwh * 1000;

  const realWorldRange = {{
    city: Number((usableWh / (baseWhPerKm * 0.88 * resStd * (1 + hvacPenalty))).toFixed(1)),
    highway: Number(
      (usableWh / (baseWhPerKm * 1.12 * resHigh * (1 + hvacPenalty * 0.75))).toFixed(1)
    ),
    combined: Number(
      (usableWh / (baseWhPerKm * 0.98 * resStd * (1 + hvacPenalty * 0.9))).toFixed(1)
    ),
    extreme_weather: Number(
      (
        usableWh /
        (baseWhPerKm * 1.26 * resHigh * (1 + Math.max(hvacPenalty * 1.35, 0.16)))
      ).toFixed(1)
    ),
  }};

  // 5-year projection using the exported edge tree ensemble
  const annualKm = Math.max(8000, Math.min(35000, request.odometer_km / Math.max(0.5, request.vehicle_age_years)));
  const optDc = Math.min(request.dc_fast_charge_pct, 20);
  const optLimit = Math.min(request.avg_charge_limit_pct, 80);

  const currSeries: number[] = [];
  const optSeries: number[] = [];
  for (let y = 0; y <= 5; y++) {{
    const pAge = Math.min(15, request.vehicle_age_years + y);
    const pOdo = Math.min(500000, request.odometer_km + y * annualKm);
    currSeries.push(predictEdgeSoh(buildFeatureVector(request, pAge, pOdo), specs.chemistry, pAge));
    optSeries.push(
      predictEdgeSoh(buildFeatureVector(request, pAge, pOdo, optDc, optLimit), specs.chemistry, pAge)
    );
  }}

  const forecast: DegradationForecastPoint[] = [];
  let prevCurr = predictedSoh;
  let prevOpt = predictedSoh;
  const floorStep = specs.chemistry === "LFP" ? 0.45 : 0.65;
  for (let y = 1; y <= 5; y++) {{
    const mCurr = Math.max(floorStep, currSeries[y - 1] - currSeries[y]);
    const mOpt = Math.min(mCurr, Math.max(floorStep * 0.8, optSeries[y - 1] - optSeries[y]));
    const nextCurr = Number(Math.max(50, prevCurr - mCurr).toFixed(2));
    const nextOpt = Number(Math.max(50, Math.min(100, Math.max(nextCurr, prevOpt - mOpt))).toFixed(2));
    forecast.push({{ year: y, current_habit_soh: nextCurr, optimal_habit_soh: nextOpt }});
    prevCurr = nextCurr;
    prevOpt = nextOpt;
  }}

  // Perturbation-based edge feature attributions vs baseline
  const baselineVec = buildFeatureVector({{
    ...request,
    vehicle_age_years: 3.0,
    odometer_km: 40000,
    dc_fast_charge_pct: 25,
    avg_charge_limit_pct: 85,
    avg_ambient_temp_c: 22,
  }});
  const baselineSoh = predictEdgeSoh(baselineVec, specs.chemistry, 3.0);
  const candidateLabels: [number, string, string][] = [
    [0, "Vehicle Age", `${{request.vehicle_age_years.toFixed(1)}} years of calendar aging.`],
    [1, "Odometer Mileage", `${{request.odometer_km.toLocaleString()}} km cumulative cycle throughput.`],
    [2, "DC Fast Charge Ratio", `${{Math.round(request.dc_fast_charge_pct)}}% DC fast-charge ratio.`],
    [3, "Daily Charge Limit", `${{Math.round(request.avg_charge_limit_pct)}}% daily SoC ceiling.`],
    [4, "Ambient Temperature", `${{request.avg_ambient_temp_c.toFixed(1)}}°C operating environment.`],
  ];
  const drivers: ShapDriver[] = candidateLabels
    .map(([featIdx, label, explanation]) => {{
      const swapped = [...baselineVec];
      swapped[featIdx] = vec[featIdx];
      const delta = Number((predictEdgeSoh(swapped, specs.chemistry, request.vehicle_age_years) - baselineSoh).toFixed(2));
      return {{ feature: label, impact_pct: delta, explanation }};
    }})
    .sort((a, b) => Math.abs(b.impact_pct) - Math.abs(a.impact_pct));

  const lostKwh = Math.max(0, specs.nominal_kwh - usableKwh);
  const warrantyBuffer = Math.min(
    Math.max(0, (8 - request.vehicle_age_years) / 8),
    Math.max(0, (160000 - request.odometer_km) / 160000)
  );
  const discountRaw = -(
    lostKwh *
    (specs.pack_replacement_cost / specs.nominal_kwh) *
    (0.5 + 0.85 * (1 - warrantyBuffer))
  );

  let rating: BuyerRating = "Buy";
  let risk: PackReplacementRisk = "Low";
  let delta = 0;
  let summary = `Healthy ${{specs.chemistry}} pack at ${{predictedSoh.toFixed(1)}}% SoH (edge ML model).`;

  if (predictedSoh < 78 || (request.dc_fast_charge_pct > 80 && request.avg_ambient_temp_c > 38)) {{
    rating = "Walk Away";
    risk = "High";
    delta = Number(Math.min(discountRaw, -0.4 * specs.pack_replacement_cost).toFixed(2));
    summary = `Elevated degradation (${{predictedSoh.toFixed(1)}}% SoH); high pack replacement exposure.`;
  }} else if (predictedSoh < 88) {{
    rating = "Negotiate";
    risk = "Moderate";
    delta = Number(discountRaw.toFixed(2));
    summary = `Moderate wear (${{predictedSoh.toFixed(1)}}% SoH). Negotiate ~₹${{Math.round(Math.abs(delta)).toLocaleString("en-IN")}} adjustment.`;
  }}

  return {{
    predicted_soh_pct: predictedSoh,
    soh_confidence_interval: [ciLow, ciHigh],
    estimated_usable_kwh: usableKwh,
    real_world_range_km: realWorldRange,
    degradation_forecast_5yr: forecast,
    shap_drivers: drivers,
    buyer_verdict: {{
      rating,
      estimated_pack_replacement_risk: risk,
      adjusted_fair_value_delta: delta,
      summary,
    }},
  }};
}}
"""
    output_path.write_text(ts_source, encoding="utf-8")
    logger.info("Exported Edge TypeScript fallback model (%d trees) -> %s", len(serialized_trees), output_path)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    summary = train_soh_pipeline()
    print(json.dumps(summary, indent=2))
