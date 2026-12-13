"""Unit and integration tests for dataset builder, valuation engine, and SHAP inference."""

from pathlib import Path

import numpy as np
import pandas as pd

from app.core.presets import EV_PRESETS
from app.core.valuation import estimate_real_world_range, evaluate_buyer_verdict
from app.ml.dataset_builder import (
    FEATURE_COLUMNS,
    SOH_MAX_PCT,
    SOH_MIN_PCT,
    TARGET_COLUMN,
    generate_synthetic_ev_dataset,
    load_nasa_pcoe_calibration,
)
from app.ml.predictor import BatteryHealthPredictor
from app.schemas.battery import EvaluationRequest


def test_synthetic_dataset_shape_and_bounds() -> None:
    df, profile = generate_synthetic_ev_dataset(n_samples=15_000, random_state=42)
    assert len(df) == 15_000
    assert list(df.columns) == [*FEATURE_COLUMNS, TARGET_COLUMN]
    assert df[TARGET_COLUMN].min() >= SOH_MIN_PCT
    assert df[TARGET_COLUMN].max() <= SOH_MAX_PCT
    assert profile.cycle_fade_scale > 0


def test_nasa_pcoe_csv_calibration_loader(tmp_path: Path) -> None:
    cycles = np.arange(0, 120, 10)
    rows = []
    for c in cycles:
        rows.append(
            {"battery_id": "B0005", "cycle": c, "capacity": 2.0 * (1.0 - 0.0015 * c), "ambient_temperature": 24}
        )
        rows.append(
            {"battery_id": "B0029", "cycle": c, "capacity": 2.0 * (1.0 - 0.0022 * c), "ambient_temperature": 43}
        )
    pd.DataFrame(rows).to_csv(tmp_path / "nasa_cycles.csv", index=False)

    parsed_df, profile = load_nasa_pcoe_calibration(data_dir=tmp_path)
    assert parsed_df is not None
    assert profile.source_csv == "nasa_cycles.csv"
    assert profile.num_cycles_observed == len(rows)
    assert 0.75 <= profile.cycle_fade_scale <= 1.35
    assert 0.8 <= profile.thermal_accel_scale <= 1.4


def test_predictor_shap_and_5yr_forecast_habits() -> None:
    predictor = BatteryHealthPredictor()
    specs = EV_PRESETS["hyundai_ioniq_5"]

    harsh_request = EvaluationRequest(
        vehicle_specs=specs,
        vehicle_age_years=3.0,
        odometer_km=55_000,
        dc_fast_charge_pct=75.0,
        avg_charge_limit_pct=98.0,
        climate_zone="hot_arid",
        avg_ambient_temp_c=38.0,
        asking_price=2_800_000.0,
    )
    res = predictor.predict(harsh_request)

    assert len(res.shap_drivers) == 5
    assert all(driver.explanation for driver in res.shap_drivers)
    assert len(res.degradation_forecast_5yr) == 5
    for pt in res.degradation_forecast_5yr:
        assert pt.optimal_habit_soh >= pt.current_habit_soh

    portable = BatteryHealthPredictor(prefer_portable=True)
    assert portable.backend_mode == "portable_json"
    portable_res = portable.predict(harsh_request)
    assert abs(portable_res.predicted_soh_pct - res.predicted_soh_pct) <= 0.01
    assert portable_res.soh_confidence_interval == res.soh_confidence_interval
    assert len(portable_res.shap_drivers) == 5
    assert len(portable_res.degradation_forecast_5yr) == 5


def test_valuation_range_and_verdict_tiers() -> None:
    specs = EV_PRESETS["mg_zs_ev"]

    mild_range = estimate_real_world_range(
        estimated_usable_kwh=46.3,
        predicted_soh_pct=92.0,
        specs=specs,
        climate_zone="temperate",
        avg_ambient_temp_c=21.5,
    )
    cold_range = estimate_real_world_range(
        estimated_usable_kwh=46.3,
        predicted_soh_pct=92.0,
        specs=specs,
        climate_zone="cold",
        avg_ambient_temp_c=-2.0,
    )
    assert mild_range["city"] > mild_range["combined"] > mild_range["highway"] > mild_range["extreme_weather"]
    assert cold_range["combined"] < mild_range["combined"]

    buy_req = EvaluationRequest(
        vehicle_specs=specs,
        vehicle_age_years=2.0,
        odometer_km=24_000,
        dc_fast_charge_pct=15.0,
        avg_charge_limit_pct=85.0,
        climate_zone="temperate",
        avg_ambient_temp_c=22.0,
        asking_price=1_800_000.0,
    )
    buy_verdict = evaluate_buyer_verdict(
        predicted_soh_pct=94.0,
        estimated_usable_kwh=47.3,
        specs=specs,
        request=buy_req,
    )
    assert buy_verdict.rating == "Buy"
    assert buy_verdict.adjusted_fair_value_delta == 0.0

    neg_req = EvaluationRequest(
        vehicle_specs=specs,
        vehicle_age_years=5.0,
        odometer_km=95_000,
        dc_fast_charge_pct=45.0,
        avg_charge_limit_pct=92.0,
        climate_zone="hot_humid",
        avg_ambient_temp_c=31.0,
        asking_price=1_400_000.0,
    )
    neg_verdict = evaluate_buyer_verdict(
        predicted_soh_pct=83.0,
        estimated_usable_kwh=41.7,
        specs=specs,
        request=neg_req,
    )
    assert neg_verdict.rating == "Negotiate"
    assert neg_verdict.adjusted_fair_value_delta < 0.0

    abuse_verdict = evaluate_buyer_verdict(
        predicted_soh_pct=85.0,
        estimated_usable_kwh=42.7,
        specs=specs,
        request=EvaluationRequest(
            vehicle_specs=specs,
            vehicle_age_years=2.5,
            odometer_km=60_000,
            dc_fast_charge_pct=88.0,
            avg_charge_limit_pct=100.0,
            climate_zone="hot_arid",
            avg_ambient_temp_c=40.0,
            asking_price=1_500_000.0,
        ),
    )
    assert abuse_verdict.rating == "Walk Away"
    assert abuse_verdict.estimated_pack_replacement_risk == "High"
