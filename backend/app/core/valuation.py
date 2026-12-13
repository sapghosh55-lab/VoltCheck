"""Real-world EV range valuation and used-EV buyer decision engine."""

from __future__ import annotations

from typing import Final

from app.schemas.battery import (
    BuyerRating,
    BuyerVerdict,
    EvaluationRequest,
    PackReplacementRisk,
    RealWorldRangeKm,
    VehicleSpecs,
)

WARRANTY_YEARS: Final[float] = 8.0
WARRANTY_KM: Final[float] = 160_000.0
THERMAL_SWEET_SPOT_C: Final[float] = 21.5

CLIMATE_HVAC_BIAS: Final[dict[str, float]] = {
    "temperate": 0.0,
    "hot_humid": 0.03,
    "hot_arid": 0.02,
    "cold": 0.025,
}


def compute_base_efficiency_wh_per_km(specs: VehicleSpecs) -> float:
    """Return baseline vehicle drivetrain consumption in Wh/km from `VehicleSpecs`."""
    if specs.efficiency_wh_per_km is not None:
        return float(specs.efficiency_wh_per_km)
    return (specs.nominal_kwh * 1000.0) / specs.rated_range_km


def compute_hvac_load_penalty(avg_ambient_temp_c: float, climate_zone: str) -> float:
    """
    Estimate fractional energy consumption penalty from cabin HVAC and thermal management.

    Mild ambient conditions (~16-24°C) incur minimal penalty; hotter (>24°C) or colder (<16°C)
    operating temperatures add compressor or resistive/heat-pump battery heating loads.
    """
    if avg_ambient_temp_c > 24.0:
        thermal_penalty = (avg_ambient_temp_c - 24.0) * 0.0085
    elif avg_ambient_temp_c < 16.0:
        thermal_penalty = (16.0 - avg_ambient_temp_c) * 0.0115
    else:
        thermal_penalty = abs(avg_ambient_temp_c - THERMAL_SWEET_SPOT_C) * 0.0015

    zone_bias = CLIMATE_HVAC_BIAS.get(climate_zone, 0.0)
    return min(0.45, thermal_penalty + zone_bias)


def compute_internal_resistance_factor(predicted_soh_pct: float, *, high_load: bool = False) -> float:
    """
    Model I^2*R internal-resistance energy loss growth as SoH declines.

    Aged packs exhibit higher internal impedance, causing greater voltage sag under
    sustained high-current loads (highway speeds or extreme weather).
    """
    soh_drop_frac = max(0.0, (100.0 - predicted_soh_pct) / 100.0)
    sensitivity = 0.42 if high_load else 0.28
    return 1.0 + soh_drop_frac * sensitivity


def estimate_real_world_range(
    *,
    estimated_usable_kwh: float,
    predicted_soh_pct: float,
    specs: VehicleSpecs,
    climate_zone: str,
    avg_ambient_temp_c: float,
) -> RealWorldRangeKm:
    """
    Compute real-world range across city, highway, combined, and extreme_weather scenarios.

    Combines `estimated_usable_kwh`, drivetrain Wh/km efficiency, ambient HVAC load,
    and SoH-dependent battery internal resistance losses.
    """
    base_wh_per_km = compute_base_efficiency_wh_per_km(specs)
    hvac_penalty = compute_hvac_load_penalty(avg_ambient_temp_c, climate_zone)
    res_standard = compute_internal_resistance_factor(predicted_soh_pct, high_load=False)
    res_high_load = compute_internal_resistance_factor(predicted_soh_pct, high_load=True)

    # City benefits from regen braking; highway faces aerodynamic drag and higher C-rates.
    city_wh_per_km = base_wh_per_km * 0.88 * res_standard * (1.0 + hvac_penalty)
    highway_wh_per_km = base_wh_per_km * 1.12 * res_high_load * (1.0 + hvac_penalty * 0.75)
    combined_wh_per_km = base_wh_per_km * 0.98 * res_standard * (1.0 + hvac_penalty * 0.90)
    extreme_wh_per_km = base_wh_per_km * 1.26 * res_high_load * (1.0 + max(hvac_penalty * 1.35, 0.16))

    usable_wh = estimated_usable_kwh * 1000.0
    return {
        "city": round(usable_wh / city_wh_per_km, 1),
        "highway": round(usable_wh / highway_wh_per_km, 1),
        "combined": round(usable_wh / combined_wh_per_km, 1),
        "extreme_weather": round(usable_wh / extreme_wh_per_km, 1),
    }


def evaluate_buyer_verdict(
    *,
    predicted_soh_pct: float,
    estimated_usable_kwh: float,
    specs: VehicleSpecs,
    request: EvaluationRequest,
) -> BuyerVerdict:
    """
    Determine used-EV buyer rating (`Buy`, `Negotiate`, `Walk Away`) and fair-value adjustment.

    Rules:
    - `Buy`: SoH >= 88% and degradation rate within normal fleet norms without severe abuse.
    - `Negotiate`: SoH between 78% and 87.9% (or elevated degradation rate with SoH >= 78%),
      with suggested discount proportional to lost usable kWh and remaining 8yr/160k km warranty buffer.
    - `Walk Away`: SoH < 78% or severe thermal/fast-charge abuse indicating imminent pack risk.
    """
    nominal_kwh = specs.nominal_kwh
    lost_usable_kwh = max(0.0, nominal_kwh - estimated_usable_kwh)

    # Remaining battery warranty buffer (typical 8-year / 160,000 km OEM coverage)
    age_buffer = max(0.0, (WARRANTY_YEARS - request.vehicle_age_years) / WARRANTY_YEARS)
    odo_buffer = max(0.0, (WARRANTY_KM - request.odometer_km) / WARRANTY_KM)
    remaining_warranty_buffer = min(age_buffer, odo_buffer)

    # Fleet-norm SoH floor accounting for non-linear sqrt(age) SEI formation + mileage wear
    chem_weight = 0.78 if specs.chemistry == "LFP" else (1.05 if specs.chemistry == "NCA" else 1.0)
    expected_fleet_loss_pct = (
        3.2 * (request.vehicle_age_years ** 0.5) + (request.odometer_km / 100_000.0) * 3.0
    ) * chem_weight
    fleet_norm_soh_floor = max(78.0, 100.0 - expected_fleet_loss_pct - 4.0)
    within_fleet_norms = predicted_soh_pct >= fleet_norm_soh_floor

    effective_age = max(1.0, request.vehicle_age_years)
    annual_loss_pct = (100.0 - predicted_soh_pct) / effective_age

    # Severe thermal / fast-charging abuse heuristics
    extreme_temp_with_heavy_dc = request.dc_fast_charge_pct > 80.0 and (
        request.avg_ambient_temp_c > 38.0 or request.avg_ambient_temp_c < 2.0
    )
    high_nickel_full_charge_dc_abuse = (
        specs.chemistry in {"NMC", "NCA"}
        and request.dc_fast_charge_pct > 85.0
        and request.avg_charge_limit_pct >= 98.0
    )
    runaway_fade = request.vehicle_age_years >= 1.0 and annual_loss_pct > 6.5
    severe_abuse = extreme_temp_with_heavy_dc or high_nickel_full_charge_dc_abuse or runaway_fade

    # Cost per lost kWh scaled by out-of-warranty exposure (0.50..1.35x)
    cost_per_kwh = specs.pack_replacement_cost / nominal_kwh
    warranty_exposure_multiplier = 0.50 + 0.85 * (1.0 - remaining_warranty_buffer)
    proportional_discount = -(lost_usable_kwh * cost_per_kwh * warranty_exposure_multiplier)

    if predicted_soh_pct < 78.0 or severe_abuse:
        rating: BuyerRating = "Walk Away"
        risk: PackReplacementRisk = "High"
        base_walk_discount = min(proportional_discount, -0.40 * specs.pack_replacement_cost)
        if request.asking_price is not None and request.asking_price > 0:
            fair_value_delta = round(max(-request.asking_price * 0.65, base_walk_discount), 2)
        else:
            fair_value_delta = round(base_walk_discount, 2)

        if severe_abuse and predicted_soh_pct >= 78.0:
            summary = (
                f"Severe fast-charging or thermal stress profile detected on {specs.chemistry} pack "
                f"({predicted_soh_pct:.1f}% SoH); high risk of accelerated degradation."
            )
        else:
            summary = (
                f"Elevated degradation ({predicted_soh_pct:.1f}% SoH, {lost_usable_kwh:.1f} kWh lost) "
                f"with {remaining_warranty_buffer * 100:.0f}% warranty buffer remaining; "
                f"high pack replacement exposure (~₹{specs.pack_replacement_cost:,.0f})."
            )

    elif predicted_soh_pct < 88.0 or not within_fleet_norms:
        rating = "Negotiate"
        risk = "Moderate"
        if request.asking_price is not None and request.asking_price > 0:
            fair_value_delta = round(max(-request.asking_price * 0.35, proportional_discount), 2)
        else:
            fair_value_delta = round(max(-0.65 * specs.pack_replacement_cost, proportional_discount), 2)

        summary = (
            f"Moderate battery wear ({predicted_soh_pct:.1f}% SoH, {lost_usable_kwh:.1f} kWh lost) "
            f"with {remaining_warranty_buffer * 100:.0f}% OEM warranty buffer left. "
            f"Negotiate a discount of ~₹{abs(fair_value_delta):,.0f} to price in capacity fade."
        )

    else:
        rating = "Buy"
        risk = "Low"
        fair_value_delta = 0.0
        summary = (
            f"Healthy {specs.chemistry} pack at {predicted_soh_pct:.1f}% SoH "
            f"({annual_loss_pct:.2f}%/yr fade within fleet norms, "
            f"{remaining_warranty_buffer * 100:.0f}% warranty buffer remaining)."
        )

    return BuyerVerdict(
        rating=rating,
        estimated_pack_replacement_risk=risk,
        adjusted_fair_value_delta=fair_value_delta,
        summary=summary,
    )
