"""Real-time LightGBM + SHAP inference and 5-year degradation forecaster."""

from __future__ import annotations

from functools import lru_cache
import gzip
import json
import logging
from pathlib import Path
from typing import Any, Final

import numpy as np

logger = logging.getLogger(__name__)

from app.core.config import get_settings
from app.core.valuation import (
    compute_base_efficiency_wh_per_km,
    estimate_real_world_range,
    evaluate_buyer_verdict,
)
from app.ml.dataset_builder import (
    SOH_MAX_PCT,
    SOH_MIN_PCT,
    build_feature_row,
)
from app.schemas.battery import (
    DegradationForecastPoint,
    EvaluationRequest,
    EvaluationResponse,
    ShapDriver,
    VehicleSpecs,
)

FEATURE_DISPLAY_NAMES: Final[dict[str, str]] = {
    "vehicle_age_years": "Vehicle Age",
    "odometer_km": "Odometer Mileage",
    "dc_fast_charge_pct": "DC Fast Charge Ratio",
    "avg_charge_limit_pct": "Daily Charge Limit",
    "avg_ambient_temp_c": "Ambient Temperature",
    "climate_severity": "Climate Zone",
    "is_lfp_chemistry": "Battery Chemistry",
    "nominal_pack_kwh": "Pack Capacity",
    "efficiency_kwh_per_100km": "Drivetrain Efficiency",
}

OPTIMAL_DC_FAST_CHARGE_PCT: Final[float] = 20.0
OPTIMAL_CHARGE_LIMIT_PCT: Final[float] = 80.0
TOP_SHAP_DRIVERS: Final[int] = 5


class _PortableBooster:
    """Zero-dependency tree ensemble evaluator compatible with LightGBM dumped trees."""

    def __init__(self, trees: list[list[list[float | int]]]) -> None:
        self.trees = trees

    def predict_row(self, row: list[float]) -> float:
        total = 0.0
        for nodes in self.trees:
            idx = 0
            while True:
                node = nodes[idx]
                if len(node) == 1:
                    total += float(node[0])
                    break
                idx = int(node[2]) if row[int(node[0])] <= float(node[1]) else int(node[3])
        return total

    def predict(self, X_np: np.ndarray) -> np.ndarray:
        rows = X_np.tolist()
        return np.array([self.predict_row(row) for row in rows], dtype=np.float64)


class _PortableExplainer:
    """Fast tree-path feature attribution matching LightGBM tree expected values."""

    def __init__(self, trees: list[list[list[float | int]]], n_features: int) -> None:
        self.trees = trees
        self.n_features = n_features

    def shap_values(self, X_np: np.ndarray) -> np.ndarray:
        row = X_np[0].tolist()
        phi = [0.0] * self.n_features
        for nodes in self.trees:
            node = nodes[0]
            if len(node) == 1:
                continue
            prev_exp = float(node[4])
            while True:
                feat = int(node[0])
                thresh = float(node[1])
                nxt_idx = int(node[2]) if row[feat] <= thresh else int(node[3])
                nxt = nodes[nxt_idx]
                if len(nxt) == 1:
                    phi[feat] += float(nxt[0]) - prev_exp
                    break
                nxt_exp = float(nxt[4])
                phi[feat] += nxt_exp - prev_exp
                prev_exp = nxt_exp
                node = nxt
        return np.array([phi], dtype=np.float64)


class BatteryHealthPredictor:
    """Inference engine loading LightGBM + SHAP or portable JSON tree artifacts."""

    def __init__(
        self,
        artifact_path: str | Path | None = None,
        *,
        prefer_portable: bool = False,
    ) -> None:
        settings = get_settings()
        artifacts_dir = Path(__file__).resolve().parent / "artifacts"
        default_path = artifacts_dir / "soh_model.joblib"
        resolved = Path(artifact_path) if artifact_path else Path(settings.model_artifact_path)
        if not resolved.is_absolute():
            backend_root = Path(__file__).resolve().parents[2]
            candidate = backend_root / resolved
            resolved = candidate if candidate.exists() else default_path

        portable_path = resolved if resolved.suffix == ".gz" else resolved.parent / "soh_portable_model.json.gz"
        if not portable_path.exists():
            portable_path = artifacts_dir / "soh_portable_model.json.gz"

        bundle: dict[str, Any] | None = None
        if not prefer_portable and resolved.exists() and resolved.suffix != ".gz":
            bundle = self._try_load_joblib_bundle(resolved)

        if bundle is not None:
            self.artifact_path = resolved
            self.backend_mode = "joblib"
            self._bundle = bundle
            self.model_version: str = str(bundle.get("model_version", "1.0.0"))
            self.feature_names: list[str] = list(bundle["feature_names"])
            self.point_booster = bundle["point_model"].booster_
            self.quantile_low_booster = bundle["quantile_low_model"].booster_
            self.quantile_high_booster = bundle["quantile_high_model"].booster_
            self.explainer = bundle["explainer"]
            self.cqr_margin: float = float(bundle.get("cqr_margin", 0.0))
        elif portable_path.exists():
            portable = self._load_portable_bundle(portable_path)
            self.artifact_path = portable_path
            self.backend_mode = "portable_json"
            self._bundle = portable
            self.model_version = str(portable.get("model_version", "1.0.0"))
            self.feature_names = list(portable["feature_names"])
            self.point_booster = _PortableBooster(portable["point_trees"])
            self.quantile_low_booster = _PortableBooster(portable["quantile_low_trees"])
            self.quantile_high_booster = _PortableBooster(portable["quantile_high_trees"])
            self.explainer = _PortableExplainer(portable["point_trees"], len(self.feature_names))
            self.cqr_margin = float(portable.get("cqr_margin", 0.0))
        else:
            raise FileNotFoundError(
                f"Trained SoH model artifact not found at '{resolved}' or '{portable_path}'. "
                "Run `python -m app.ml.train` from `/backend` to generate artifacts."
            )

    @staticmethod
    def _try_load_joblib_bundle(path: Path) -> dict[str, Any] | None:
        try:
            import joblib  # noqa: PLC0415

            bundle = joblib.load(path)
            required_keys = {
                "feature_names",
                "point_model",
                "quantile_low_model",
                "quantile_high_model",
                "explainer",
            }
            missing = required_keys - set(bundle.keys())
            if missing:
                raise ValueError(
                    f"Model artifact bundle at '{path}' is missing keys: {sorted(missing)}"
                )
            _ = bundle["point_model"].booster_
            _ = bundle["quantile_low_model"].booster_
            _ = bundle["quantile_high_model"].booster_
            return bundle
        except Exception as exc:
            logger.warning(
                "Could not load joblib bundle '%s' (%s); falling back to portable JSON trees.",
                path,
                exc,
            )
            return None

    @staticmethod
    def _load_portable_bundle(path: Path) -> dict[str, Any]:
        raw = gzip.decompress(path.read_bytes()).decode("utf-8")
        portable = json.loads(raw)
        required_keys = {
            "feature_names",
            "point_trees",
            "quantile_low_trees",
            "quantile_high_trees",
        }
        missing = required_keys - set(portable.keys())
        if missing:
            raise ValueError(f"Portable model at '{path}' is missing keys: {sorted(missing)}")
        return portable

    def _to_array(self, feature_row: dict[str, float]) -> np.ndarray:
        return np.array([[feature_row[col] for col in self.feature_names]], dtype=np.float64)

    def predict(self, request: EvaluationRequest) -> EvaluationResponse:
        """Predict SoH, calibrated 80% interval, real-world range, SHAP drivers, 5-yr forecast, and verdict."""
        specs = request.vehicle_specs
        feature_row = build_feature_row(
            specs=specs,
            vehicle_age_years=request.vehicle_age_years,
            odometer_km=request.odometer_km,
            dc_fast_charge_pct=request.dc_fast_charge_pct,
            avg_charge_limit_pct=request.avg_charge_limit_pct,
            climate_zone=request.climate_zone,
            avg_ambient_temp_c=request.avg_ambient_temp_c,
        )
        X_np = self._to_array(feature_row)

        raw_point = float(self.point_booster.predict(X_np)[0])
        # High-nickel NCA exhibits slightly higher calendar sensitivity than NMC
        if specs.chemistry == "NCA" and request.vehicle_age_years > 0:
            raw_point -= min(1.5, request.vehicle_age_years * 0.15)
        predicted_soh = round(float(np.clip(raw_point, SOH_MIN_PCT, SOH_MAX_PCT)), 2)

        raw_q10 = float(self.quantile_low_booster.predict(X_np)[0])
        raw_q90 = float(self.quantile_high_booster.predict(X_np)[0])
        ordered_low = min(raw_q10, raw_q90) - self.cqr_margin
        ordered_high = max(raw_q10, raw_q90) + self.cqr_margin

        ci_low = round(float(np.clip(min(ordered_low, predicted_soh), 0.0, 100.0)), 2)
        ci_high = round(float(np.clip(max(ordered_high, predicted_soh), 0.0, 100.0)), 2)

        usable_kwh = round(specs.nominal_kwh * (predicted_soh / 100.0), 2)

        real_world_range = estimate_real_world_range(
            estimated_usable_kwh=usable_kwh,
            predicted_soh_pct=predicted_soh,
            specs=specs,
            climate_zone=request.climate_zone,
            avg_ambient_temp_c=request.avg_ambient_temp_c,
        )

        shap_drivers = self._compute_shap_drivers(X_np, request=request, specs=specs)
        forecast = self._compute_5yr_forecast(request=request, specs=specs, current_soh=predicted_soh)
        verdict = evaluate_buyer_verdict(
            predicted_soh_pct=predicted_soh,
            estimated_usable_kwh=usable_kwh,
            specs=specs,
            request=request,
        )

        return EvaluationResponse(
            predicted_soh_pct=predicted_soh,
            soh_confidence_interval=(ci_low, ci_high),
            estimated_usable_kwh=usable_kwh,
            real_world_range_km=real_world_range,
            degradation_forecast_5yr=forecast,
            shap_drivers=shap_drivers,
            buyer_verdict=verdict,
        )

    def _compute_shap_drivers(
        self,
        X_np: np.ndarray,
        *,
        request: EvaluationRequest,
        specs: VehicleSpecs,
    ) -> list[ShapDriver]:
        raw_shap = self.explainer.shap_values(X_np)
        if isinstance(raw_shap, list):
            raw_shap = raw_shap[0]
        values = np.asarray(raw_shap, dtype=np.float64).reshape(-1)

        paired = sorted(
            zip(self.feature_names, values, strict=True),
            key=lambda item: abs(float(item[1])),
            reverse=True,
        )[:TOP_SHAP_DRIVERS]

        return [
            ShapDriver(
                feature=FEATURE_DISPLAY_NAMES.get(feat, feat),
                impact_pct=round(float(val), 2),
                explanation=self._explain_feature(feat, float(val), request=request, specs=specs),
            )
            for feat, val in paired
        ]

    @staticmethod
    def _explain_feature(
        feature_key: str,
        impact_pct: float,
        *,
        request: EvaluationRequest,
        specs: VehicleSpecs,
    ) -> str:
        is_positive = impact_pct >= 0.0

        if feature_key == "dc_fast_charge_pct":
            pct = round(request.dc_fast_charge_pct)
            if request.dc_fast_charge_pct > 40.0 and not is_positive:
                return f"Frequent DC fast charging ({pct}%) accelerates lithium plating and thermal cell stress"
            if is_positive:
                return f"Low DC fast-charging reliance ({pct}%) preserves anode integrity compared to fleet average"
            return f"Moderate DC fast-charging share ({pct}%) contributes minor cumulative cell stress"

        if feature_key == "vehicle_age_years":
            age = request.vehicle_age_years
            if is_positive:
                return f"Younger pack age ({age:.1f} yrs) limits calendar SEI layer growth"
            return f"{age:.1f} years of calendar aging increases SEI impedance and passive capacity fade"

        if feature_key == "odometer_km":
            km = request.odometer_km
            if is_positive:
                return f"Lower cumulative mileage ({km:,} km) keeps total energy throughput cycles modest"
            return f"High mileage ({km:,} km) increases cumulative charge-discharge cycle wear"

        if feature_key == "avg_charge_limit_pct":
            limit = round(request.avg_charge_limit_pct)
            if request.avg_charge_limit_pct >= 90.0 and not is_positive:
                return f"High daily charge target ({limit}%) increases cathode oxidation stress, especially near 100% SoC"
            if is_positive:
                return f"Conservative daily charge limit ({limit}%) reduces high-voltage calendar degradation"
            return f"Daily charge target ({limit}%) adds slight high-SoC storage wear"

        if feature_key == "avg_ambient_temp_c":
            temp = request.avg_ambient_temp_c
            if temp > 35.0 and not is_positive:
                return f"Sustained high ambient heat ({temp:.1f}°C) accelerates Arrhenius electrolyte and SEI aging"
            if temp < 5.0 and not is_positive:
                return f"Cold operating temperatures ({temp:.1f}°C) elevate internal resistance and fast-charge plating risk"
            if is_positive:
                return f"Mild average ambient temperature ({temp:.1f}°C) keeps thermal degradation near baseline"
            return f"Operating temperature ({temp:.1f}°C) introduces moderate thermal aging pressure"

        if feature_key == "is_lfp_chemistry":
            if specs.chemistry == "LFP":
                return "LFP cathode chemistry provides superior cycle durability and thermal stability"
            return f"{specs.chemistry} chemistry delivers higher energy density with steeper cycle and high-SoC aging sensitivity"

        if feature_key == "climate_severity":
            zone_label = request.climate_zone.replace("_", " ")
            if is_positive:
                return f"Operating in a {zone_label} climate minimizes environmental thermal stress"
            return f"Operating in a {zone_label} climate adds environmental thermal load to the pack"

        if feature_key == "nominal_pack_kwh":
            kwh = specs.nominal_kwh
            if is_positive:
                return f"Larger {kwh:.1f} kWh pack spreads energy throughput across more capacity, lowering cycle depth"
            return f"Compact {kwh:.1f} kWh pack accumulates equivalent full cycles faster per kilometer driven"

        eff_kwh_100 = round(compute_base_efficiency_wh_per_km(specs) / 10.0, 1)
        if is_positive:
            return f"Efficient drivetrain consumption ({eff_kwh_100} kWh/100km) lowers total energy throughput per km"
        return f"Higher drivetrain energy demand ({eff_kwh_100} kWh/100km) increases cycle throughput per km"

    def _compute_5yr_forecast(
        self,
        *,
        request: EvaluationRequest,
        specs: VehicleSpecs,
        current_soh: float,
    ) -> list[DegradationForecastPoint]:
        """Project 5-year forward SoH under current habits vs optimal (20% DC, 80% SoC cap)."""
        effective_age = max(0.5, request.vehicle_age_years)
        annual_km = float(np.clip(request.odometer_km / effective_age, 8_000.0, 35_000.0))

        base_row = build_feature_row(
            specs=specs,
            vehicle_age_years=request.vehicle_age_years,
            odometer_km=request.odometer_km,
            dc_fast_charge_pct=request.dc_fast_charge_pct,
            avg_charge_limit_pct=request.avg_charge_limit_pct,
            climate_zone=request.climate_zone,
            avg_ambient_temp_c=request.avg_ambient_temp_c,
        )
        opt_dc = min(request.dc_fast_charge_pct, OPTIMAL_DC_FAST_CHARGE_PCT)
        opt_limit = min(request.avg_charge_limit_pct, OPTIMAL_CHARGE_LIMIT_PCT)

        age_idx = self.feature_names.index("vehicle_age_years")
        odo_idx = self.feature_names.index("odometer_km")
        dc_idx = self.feature_names.index("dc_fast_charge_pct")
        lim_idx = self.feature_names.index("avg_charge_limit_pct")

        base_vec = np.array([base_row[col] for col in self.feature_names], dtype=np.float64)
        batch = np.repeat(base_vec[np.newaxis, :], 12, axis=0)

        for year_offset in range(6):
            proj_age = min(15.0, request.vehicle_age_years + year_offset)
            proj_odo = min(500_000.0, request.odometer_km + year_offset * annual_km)
            batch[year_offset, age_idx] = proj_age
            batch[year_offset, odo_idx] = proj_odo

            opt_row_idx = 6 + year_offset
            batch[opt_row_idx, age_idx] = proj_age
            batch[opt_row_idx, odo_idx] = proj_odo
            batch[opt_row_idx, dc_idx] = opt_dc
            batch[opt_row_idx, lim_idx] = opt_limit

        preds = self.point_booster.predict(batch)
        preds_curr = preds[:6]
        preds_opt = preds[6:]

        forecast: list[DegradationForecastPoint] = []
        prev_curr = current_soh
        prev_opt = current_soh
        chem_floor_step = 0.45 if specs.chemistry == "LFP" else 0.65

        for year in range(1, 6):
            marginal_curr = max(chem_floor_step, float(preds_curr[year - 1] - preds_curr[year]))
            marginal_opt = max(chem_floor_step * 0.8, float(preds_opt[year - 1] - preds_opt[year]))
            marginal_opt = min(marginal_opt, marginal_curr)

            next_curr = round(max(50.0, prev_curr - marginal_curr), 2)
            next_opt = round(max(50.0, min(100.0, max(next_curr, prev_opt - marginal_opt))), 2)

            forecast.append(
                DegradationForecastPoint(
                    year=year,
                    current_habit_soh=next_curr,
                    optimal_habit_soh=next_opt,
                )
            )
            prev_curr = next_curr
            prev_opt = next_opt

        return forecast


@lru_cache(maxsize=1)
def get_predictor() -> BatteryHealthPredictor:
    """Return a cached BatteryHealthPredictor singleton (loaded once at startup)."""
    return BatteryHealthPredictor()


def evaluate_battery(request: EvaluationRequest) -> EvaluationResponse:
    """Evaluate battery health using the cached LightGBM + SHAP predictor."""
    return get_predictor().predict(request=request)
