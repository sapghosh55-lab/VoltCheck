"""Dataset generation and NASA PCoE-compatible calibration for EV battery SoH modeling."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Final

import numpy as np

if TYPE_CHECKING:
    import pandas as pd

from app.core.presets import EV_PRESETS
from app.schemas.battery import VehicleSpecs

DEFAULT_DATA_DIR: Final[Path] = Path(__file__).resolve().parents[2] / "data"

CLIMATE_ZONES: Final[tuple[str, ...]] = ("temperate", "hot_humid", "hot_arid", "cold")

CLIMATE_SEVERITY_MAP: Final[dict[str, float]] = {
    "temperate": 0.0,
    "cold": 1.0,
    "hot_humid": 2.0,
    "hot_arid": 3.0,
}

FEATURE_COLUMNS: Final[list[str]] = [
    "vehicle_age_years",
    "odometer_km",
    "dc_fast_charge_pct",
    "avg_charge_limit_pct",
    "avg_ambient_temp_c",
    "climate_severity",
    "is_lfp_chemistry",
    "nominal_pack_kwh",
    "efficiency_kwh_per_100km",
]

TARGET_COLUMN: Final[str] = "soh_pct"

SOH_MIN_PCT: Final[float] = 58.0
SOH_MAX_PCT: Final[float] = 100.0

# Arrhenius constants (effective activation energy for SEI calendar growth)
GAS_CONSTANT_J_MOL_K: Final[float] = 8.314462618
ACTIVATION_ENERGY_J_MOL: Final[float] = 24_500.0
REFERENCE_TEMP_K: Final[float] = 298.15  # 25°C


@dataclass(frozen=True)
class NasaCalibrationProfile:
    """Empirical aging parameters extracted from cycle-level aging CSVs (or defaults)."""

    source_csv: str | None
    num_cycles_observed: int
    cycle_fade_scale: float
    thermal_accel_scale: float


def compute_efficiency_kwh_per_100km(specs: VehicleSpecs) -> float:
    """Compute drivetrain energy consumption in kWh per 100 km from `VehicleSpecs`."""
    wh_per_km = specs.efficiency_wh_per_km or ((specs.nominal_kwh * 1000.0) / specs.rated_range_km)
    return round(wh_per_km / 10.0, 4)


def build_feature_row(
    *,
    specs: VehicleSpecs,
    vehicle_age_years: float,
    odometer_km: int | float,
    dc_fast_charge_pct: float,
    avg_charge_limit_pct: float,
    climate_zone: str,
    avg_ambient_temp_c: float,
) -> dict[str, float]:
    """Convert raw evaluation inputs and `VehicleSpecs` into the 9-feature model dict."""
    if climate_zone not in CLIMATE_SEVERITY_MAP:
        raise ValueError(f"Unsupported climate_zone '{climate_zone}'")

    return {
        "vehicle_age_years": float(vehicle_age_years),
        "odometer_km": float(odometer_km),
        "dc_fast_charge_pct": float(dc_fast_charge_pct),
        "avg_charge_limit_pct": float(avg_charge_limit_pct),
        "avg_ambient_temp_c": float(avg_ambient_temp_c),
        "climate_severity": CLIMATE_SEVERITY_MAP[climate_zone],
        "is_lfp_chemistry": 1.0 if specs.chemistry == "LFP" else 0.0,
        "nominal_pack_kwh": float(specs.nominal_kwh),
        "efficiency_kwh_per_100km": compute_efficiency_kwh_per_100km(specs),
    }


def _find_matching_column(columns: list[str], candidates: tuple[str, ...]) -> str | None:
    lowered = {col.strip().lower(): col for col in columns}
    for candidate in candidates:
        if candidate in lowered:
            return lowered[candidate]
    return None


def load_nasa_pcoe_calibration(
    data_dir: Path | None = None,
) -> tuple[pd.DataFrame | None, NasaCalibrationProfile]:
    """
    Scan `data_dir` for a NASA Ames PCoE-style cycle-level battery aging CSV.

    Expected flexible columns include cycle index (`cycle`, `id_cycle`, `cycle_number`),
    capacity or SoH (`capacity`, `capacity_ah`, `soh`, `soh_pct`), and optional
    ambient temperature (`ambient_temperature`, `temp_c`, `temperature_c`) and `battery_id`.
    """
    import pandas as pd

    target_dir = data_dir or DEFAULT_DATA_DIR
    default_profile = NasaCalibrationProfile(
        source_csv=None,
        num_cycles_observed=0,
        cycle_fade_scale=1.0,
        thermal_accel_scale=1.0,
    )

    if not target_dir.exists() or not target_dir.is_dir():
        return None, default_profile

    csv_files = sorted(target_dir.glob("*.csv"))
    if not csv_files:
        return None, default_profile

    for csv_path in csv_files:
        try:
            raw_df = pd.read_csv(csv_path)
        except Exception:
            continue

        if raw_df.empty:
            continue

        cols = list(raw_df.columns)
        cycle_col = _find_matching_column(cols, ("cycle", "id_cycle", "cycle_number", "cycle_idx"))
        soh_col = _find_matching_column(cols, ("soh_pct", "soh"))
        cap_col = _find_matching_column(cols, ("capacity", "capacity_ah", "discharge_capacity"))
        temp_col = _find_matching_column(
            cols, ("ambient_temperature", "temp_c", "temperature_c", "ambient_temp_c")
        )
        bat_col = _find_matching_column(cols, ("battery_id", "cell_id", "unit_id"))

        if cycle_col is None or (soh_col is None and cap_col is None):
            continue

        df = pd.DataFrame()
        df["cycle"] = pd.to_numeric(raw_df[cycle_col], errors="coerce")
        df["battery_id"] = raw_df[bat_col].astype(str) if bat_col else "cell_0"
        df["ambient_temp_c"] = (
            pd.to_numeric(raw_df[temp_col], errors="coerce").fillna(24.0) if temp_col else 24.0
        )

        if soh_col is not None:
            soh_vals = pd.to_numeric(raw_df[soh_col], errors="coerce")
            if soh_vals.dropna().max() <= 1.2:
                soh_vals = soh_vals * 100.0
            df["soh_pct"] = soh_vals
        else:
            cap_vals = pd.to_numeric(raw_df[cap_col], errors="coerce")
            df["capacity"] = cap_vals
            df = df.dropna(subset=["cycle", "capacity"]).sort_values(["battery_id", "cycle"])
            initial_caps = df.groupby("battery_id")["capacity"].transform("first").replace(0, np.nan)
            df["soh_pct"] = (df["capacity"] / initial_caps) * 100.0

        df = df.dropna(subset=["cycle", "soh_pct"])
        df = df[(df["cycle"] >= 0) & (df["soh_pct"] > 30.0) & (df["soh_pct"] <= 105.0)]
        if len(df) < 10:
            continue

        per_cell_rates: list[float] = []
        high_temp_rates: list[float] = []
        room_temp_rates: list[float] = []

        for _, grp in df.groupby("battery_id"):
            grp_sorted = grp.sort_values("cycle")
            delta_cycles = float(grp_sorted["cycle"].iloc[-1] - grp_sorted["cycle"].iloc[0])
            if delta_cycles < 20:
                continue
            fade_pct = float(grp_sorted["soh_pct"].iloc[0] - grp_sorted["soh_pct"].iloc[-1])
            rate_per_100 = max(0.2, (fade_pct / delta_cycles) * 100.0)
            per_cell_rates.append(rate_per_100)
            mean_temp = float(grp_sorted["ambient_temp_c"].mean())
            if mean_temp >= 32.0:
                high_temp_rates.append(rate_per_100)
            elif 15.0 <= mean_temp <= 28.0:
                room_temp_rates.append(rate_per_100)

        mean_rate = float(np.mean(per_cell_rates)) if per_cell_rates else 1.6
        cycle_fade_scale = float(np.clip(mean_rate / 1.6, 0.75, 1.35))

        if high_temp_rates and room_temp_rates and np.mean(room_temp_rates) > 0:
            thermal_ratio = float(np.mean(high_temp_rates) / np.mean(room_temp_rates))
            thermal_accel_scale = float(np.clip(thermal_ratio / 1.3, 0.8, 1.4))
        else:
            thermal_accel_scale = 1.0

        profile = NasaCalibrationProfile(
            source_csv=csv_path.name,
            num_cycles_observed=int(len(df)),
            cycle_fade_scale=round(cycle_fade_scale, 4),
            thermal_accel_scale=round(thermal_accel_scale, 4),
        )
        return df.reset_index(drop=True), profile

    return None, default_profile


def _sample_ambient_temp(rng: np.random.Generator, climate_zones: np.ndarray) -> np.ndarray:
    temps = np.empty(len(climate_zones), dtype=np.float64)
    for idx, zone in enumerate(climate_zones):
        if zone == "temperate":
            temps[idx] = rng.normal(19.0, 5.0)
        elif zone == "hot_humid":
            temps[idx] = rng.normal(30.5, 4.0)
        elif zone == "hot_arid":
            temps[idx] = rng.normal(34.5, 5.5)
        else:
            temps[idx] = rng.normal(3.5, 5.5)
    return np.clip(temps, -18.0, 48.0)


def generate_synthetic_ev_dataset(
    n_samples: int = 15_000,
    random_state: int = 42,
    data_dir: Path | None = None,
) -> tuple[pd.DataFrame, NasaCalibrationProfile]:
    """Generate a deterministic physics-informed synthetic EV fleet dataset."""
    import pandas as pd

    _, calibration = load_nasa_pcoe_calibration(data_dir=data_dir)
    rng = np.random.default_rng(random_state)

    presets = list(EV_PRESETS.values())
    preset_indices = rng.integers(0, len(presets), size=n_samples)

    nominal_pack_kwh = np.array([presets[i].nominal_kwh for i in preset_indices], dtype=np.float64)
    is_lfp = np.array([1.0 if presets[i].chemistry == "LFP" else 0.0 for i in preset_indices], dtype=np.float64)
    efficiency = np.array(
        [compute_efficiency_kwh_per_100km(presets[i]) for i in preset_indices], dtype=np.float64
    )

    vehicle_age_years = np.clip(
        np.where(
            rng.random(n_samples) < 0.85,
            rng.uniform(0.1, 10.5, size=n_samples),
            rng.uniform(10.5, 15.0, size=n_samples),
        ),
        0.0,
        15.0,
    )

    annual_km = rng.lognormal(mean=np.log(14_500.0), sigma=0.48, size=n_samples)
    odometer_km = np.clip(
        np.round(vehicle_age_years * annual_km + rng.normal(0.0, 1_500.0, size=n_samples)),
        0.0,
        500_000.0,
    )

    dc_fast_charge_pct = np.clip(rng.beta(1.8, 3.2, size=n_samples) * 100.0, 0.0, 100.0)
    high_dc_mask = rng.random(n_samples) < 0.25
    dc_fast_charge_pct[high_dc_mask] = rng.uniform(40.0, 100.0, size=high_dc_mask.sum())

    base_limit = np.where(
        is_lfp > 0.5, rng.normal(92.0, 7.5, size=n_samples), rng.normal(82.0, 8.5, size=n_samples)
    )
    avg_charge_limit_pct = np.clip(base_limit, 50.0, 100.0)

    climate_zone_arr = rng.choice(CLIMATE_ZONES, size=n_samples, p=[0.35, 0.25, 0.20, 0.20])
    climate_severity = np.array([CLIMATE_SEVERITY_MAP[z] for z in climate_zone_arr], dtype=np.float64)
    avg_ambient_temp_c = _sample_ambient_temp(rng, climate_zone_arr)

    temp_k = avg_ambient_temp_c + 273.15
    effective_temp_k = np.maximum(temp_k, 278.15)
    arrhenius = np.exp(
        (-ACTIVATION_ENERGY_J_MOL / GAS_CONSTANT_J_MOL_K) * ((1.0 / effective_temp_k) - (1.0 / REFERENCE_TEMP_K))
    )
    arrhenius_scaled = 1.0 + (arrhenius - 1.0) * calibration.thermal_accel_scale
    chem_calendar_weight = np.where(is_lfp > 0.5, 0.76, 1.0)
    calendar_loss_pct = 2.65 * np.sqrt(vehicle_age_years) * arrhenius_scaled * chem_calendar_weight

    total_kwh_throughput = odometer_km * (efficiency / 100.0)
    efc = total_kwh_throughput / nominal_pack_kwh
    chem_cycle_weight = np.where(is_lfp > 0.5, 0.58, 1.0)
    cycle_loss_pct = (efc / 100.0) * 1.12 * chem_cycle_weight * calibration.cycle_fade_scale

    dc_excess = np.maximum(0.0, dc_fast_charge_pct - 40.0)
    dc_stress_multiplier = 1.0 + (dc_excess / 60.0) * 0.45
    dc_direct_penalty_pct = (dc_excess / 10.0) * np.where(is_lfp > 0.5, 0.35, 0.58) * (
        0.4 + 0.6 * np.minimum(1.0, vehicle_age_years / 3.0 + efc / 300.0)
    )

    soc_excess = np.maximum(0.0, avg_charge_limit_pct - 85.0)
    soc_high_penalty_pct = (
        np.power(soc_excess / 15.0, 1.45)
        * np.where(is_lfp > 0.5, 0.65, 2.55)
        * np.sqrt(np.maximum(0.25, vehicle_age_years))
    )

    hot_excess_c = np.maximum(0.0, avg_ambient_temp_c - 35.0)
    cold_excess_c = np.maximum(0.0, 5.0 - avg_ambient_temp_c)
    heat_stress_pct = hot_excess_c * 0.24 * np.sqrt(np.maximum(0.2, vehicle_age_years))
    cold_plating_stress_pct = cold_excess_c * (0.06 + 0.004 * dc_fast_charge_pct) * np.minimum(
        1.5, 0.35 + efc / 250.0
    )

    climate_micro_pct = np.where(
        climate_zone_arr == "hot_arid",
        0.55,
        np.where(climate_zone_arr == "hot_humid", 0.35, np.where(climate_zone_arr == "cold", 0.25, 0.0)),
    ) * np.minimum(1.0, vehicle_age_years / 2.0)

    total_degradation_pct = (
        calendar_loss_pct
        + cycle_loss_pct * dc_stress_multiplier
        + dc_direct_penalty_pct
        + soc_high_penalty_pct
        + heat_stress_pct
        + cold_plating_stress_pct
        + climate_micro_pct
    )

    noise = rng.normal(0.0, 0.85, size=n_samples)
    soh_pct = np.clip(100.0 - total_degradation_pct + noise, SOH_MIN_PCT, SOH_MAX_PCT)

    df = pd.DataFrame(
        {
            "vehicle_age_years": np.round(vehicle_age_years, 3),
            "odometer_km": odometer_km,
            "dc_fast_charge_pct": np.round(dc_fast_charge_pct, 2),
            "avg_charge_limit_pct": np.round(avg_charge_limit_pct, 2),
            "avg_ambient_temp_c": np.round(avg_ambient_temp_c, 2),
            "climate_severity": climate_severity,
            "is_lfp_chemistry": is_lfp,
            "nominal_pack_kwh": nominal_pack_kwh,
            "efficiency_kwh_per_100km": efficiency,
            TARGET_COLUMN: np.round(soh_pct, 3),
        }
    )
    return df, calibration
