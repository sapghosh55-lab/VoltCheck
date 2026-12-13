"""Live 1Hz BMS/OBD-II SSE telemetry stream and Car Scanner CSV log ingestion."""

from __future__ import annotations

import asyncio
import csv
import io
import json
import math
import random
from collections.abc import AsyncIterator
from datetime import datetime, timezone
from typing import Optional

import numpy as np
from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import StreamingResponse

from app.api.v1.weather import map_weather_to_climate_zone
from app.ml.predictor import evaluate_battery
from app.schemas.battery import (
    BatteryChemistry,
    ClimateZone,
    CsvTelemetryParseResponse,
    CsvTelemetrySessionSummary,
    EvaluationRequest,
    VehicleSpecs,
)

router = APIRouter(prefix="/api/v1/telemetry", tags=["telemetry"])

NOMINAL_PACK_VOLTAGE_BY_CHEM: dict[BatteryChemistry, float] = {
    "LFP": 330.0,
    "NMC": 375.0,
    "NCA": 370.0,
}

BASE_RESISTANCE_MOHM_BY_CHEM: dict[BatteryChemistry, float] = {
    "LFP": 68.0,
    "NMC": 54.0,
    "NCA": 52.0,
}


def _find_csv_column(fieldnames: list[str], patterns: tuple[str, ...]) -> str | None:
    normalized = {name.strip().lower(): name for name in fieldnames if name}
    for pattern in patterns:
        if pattern in normalized:
            return normalized[pattern]
    for lower_name, orig_name in normalized.items():
        if any(pattern in lower_name for pattern in patterns):
            return orig_name
    return None


def _parse_float(value: str | None) -> float | None:
    if value is None:
        return None
    cleaned = value.strip().replace(",", "")
    if not cleaned:
        return None
    try:
        parsed = float(cleaned)
        return parsed if math.isfinite(parsed) else None
    except ValueError:
        return None


async def _bms_frame_generator(
    *,
    nominal_kwh: float,
    chemistry: BatteryChemistry,
    base_soh: float,
    interval_s: float,
    max_events: int | None,
) -> AsyncIterator[str]:
    """Emit simulated 1Hz UDS/OBD-II BMS packets over Server-Sent Events."""
    rng = random.Random(42)
    base_v = NOMINAL_PACK_VOLTAGE_BY_CHEM[chemistry]
    base_r_mohm = BASE_RESISTANCE_MOHM_BY_CHEM[chemistry] * (1.0 + max(0.0, (100.0 - base_soh) / 45.0))
    soc_pct = 74.0
    max_temp_c = 28.5
    tick = 0

    while max_events is None or tick < max_events:
        # Realistic city drive cycle: cruising, acceleration burst, and negative regen braking
        phase = tick % 18
        if phase in (4, 5, 13):
            target_current_a = rng.uniform(75.0, 145.0)  # acceleration spike
        elif phase in (8, 9, 16):
            target_current_a = rng.uniform(-55.0, -18.0)  # regenerative braking
        else:
            target_current_a = rng.uniform(12.0, 42.0)  # steady urban cruise

        pack_current_a = round(target_current_a + rng.gauss(0.0, 2.5), 2)

        # Open-circuit voltage shifts gently with SoC; terminal voltage includes I*R sag/rise
        soc_delta_pct = -(pack_current_a * base_v / (nominal_kwh * 1000.0 * 3600.0)) * 100.0
        soc_pct = max(8.0, min(98.0, soc_pct + soc_delta_pct * 4.0))
        if soc_pct <= 12.0:
            soc_pct = 78.0

        ocv_v = base_v * (0.91 + 0.14 * (soc_pct / 100.0))
        r_ohm = base_r_mohm / 1000.0
        pack_voltage_v = round(ocv_v - pack_current_a * r_ohm, 2)
        c_rate = round((pack_current_a * pack_voltage_v) / (nominal_kwh * 1000.0), 3)

        # Thermal rise under high |c_rate| with passive liquid/air cooling decay
        heating = (abs(c_rate) ** 1.6) * 0.45
        cooling = (max_temp_c - 26.5) * 0.08
        max_temp_c = max(18.0, min(52.0, max_temp_c + heating - cooling + rng.gauss(0.0, 0.08)))
        min_temp_c = max_temp_c - rng.uniform(1.3, 3.2)

        # Cell imbalance widens significantly when base_soh < 82%
        if base_soh < 82.0:
            imbalance_base = 28.0 + (82.0 - base_soh) * 2.2
            cell_delta_mv = round(imbalance_base + abs(c_rate) * 6.5 + rng.uniform(0.0, 8.0), 1)
        else:
            imbalance_base = 8.0 + max(0.0, (95.0 - base_soh) * 0.65)
            cell_delta_mv = round(imbalance_base + abs(c_rate) * 3.0 + rng.uniform(0.0, 3.5), 1)

        internal_resistance_mohm = round(base_r_mohm + rng.gauss(0.0, 0.6), 2)
        live_soh = round(max(40.0, min(100.0, base_soh + rng.gauss(0.0, 0.12))), 2)

        payload = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "pack_voltage_v": pack_voltage_v,
            "pack_current_a": pack_current_a,
            "c_rate": c_rate,
            "soc_pct": round(soc_pct, 2),
            "max_cell_temp_c": round(max_temp_c, 2),
            "min_cell_temp_c": round(min_temp_c, 2),
            "cell_voltage_delta_mv": cell_delta_mv,
            "internal_resistance_mohm": internal_resistance_mohm,
            "live_soh_estimate_pct": live_soh,
        }
        yield f"data: {json.dumps(payload)}\n\n"
        tick += 1

        if max_events is None or tick < max_events:
            await asyncio.sleep(interval_s)


@router.get("/stream")
async def stream_bms_telemetry(
    nominal_kwh: float = Query(40.5, ge=10.0, le=200.0),
    chemistry: BatteryChemistry = Query("NMC"),
    base_soh: float = Query(88.5, ge=40.0, le=100.0),
    interval_s: float = Query(1.0, ge=0.05, le=10.0, include_in_schema=False),
    max_events: Optional[int] = Query(default=None, ge=1, le=3600, include_in_schema=False),
) -> StreamingResponse:
    """Stream simulated 1Hz UDS/OBD-II BMS telemetry packets over Server-Sent Events (SSE)."""
    return StreamingResponse(
        _bms_frame_generator(
            nominal_kwh=nominal_kwh,
            chemistry=chemistry,
            base_soh=base_soh,
            interval_s=interval_s,
            max_events=max_events,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/parse-csv", response_model=CsvTelemetryParseResponse)
async def parse_obd_telemetry_csv(
    file: UploadFile = File(..., description="Car Scanner ELM327 / OBD-II telemetry CSV export"),
    vehicle_name: str = Form("Custom OBD-II EV"),
    chemistry: BatteryChemistry = Form("NMC"),
    nominal_kwh: float = Form(50.0, ge=10.0, le=200.0),
    rated_range_km: float = Form(400.0, ge=50.0, le=1000.0),
    pack_replacement_cost: float = Form(950_000.0, gt=0.0),
    vehicle_age_years: float = Form(3.0, ge=0.0, le=15.0),
    climate_zone: Optional[ClimateZone] = Form(None),
    asking_price: Optional[float] = Form(None),
) -> CsvTelemetryParseResponse:
    """
    Ingest a Car Scanner ELM327 / OBD-II CSV log, compute session battery metrics
    (peak C-rate, avg temperature, dV/dI internal resistance, inferred DC fast-charge %),
    and return a pre-filled EvaluationRequest plus live SoH prediction.
    """
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Uploaded CSV file is empty.",
        )

    try:
        decoded = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        decoded = raw_bytes.decode("latin-1")

    reader = csv.DictReader(io.StringIO(decoded))
    if not reader.fieldnames:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="CSV header row could not be parsed.",
        )

    fieldnames = list(reader.fieldnames)
    soc_col = _find_csv_column(fieldnames, ("soc (%)", "soc", "state of charge", "hv soc"))
    volt_col = _find_csv_column(
        fieldnames, ("hv battery voltage (v)", "pack_voltage_v", "battery voltage", "voltage")
    )
    curr_col = _find_csv_column(
        fieldnames, ("hv battery current (a)", "pack_current_a", "battery current", "current")
    )
    temp_col = _find_csv_column(
        fieldnames,
        ("hv battery temp", "battery temp", "max_cell_temp_c", "pack temp", "temp"),
    )
    odo_col = _find_csv_column(fieldnames, ("odometer (km)", "odometer", "mileage"))

    if volt_col is None or curr_col is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="CSV must include HV Battery Voltage (V) and HV Battery Current (A) columns.",
        )

    voltages: list[float] = []
    currents: list[float] = []
    temps: list[float] = []
    socs: list[float] = []
    odometers: list[float] = []

    for row in reader:
        v = _parse_float(row.get(volt_col))
        i = _parse_float(row.get(curr_col))
        if v is None or i is None:
            continue
        voltages.append(v)
        currents.append(i)

        if temp_col:
            t = _parse_float(row.get(temp_col))
            if t is not None:
                temps.append(t)
        if soc_col:
            s = _parse_float(row.get(soc_col))
            if s is not None:
                socs.append(s)
        if odo_col:
            o = _parse_float(row.get(odo_col))
            if o is not None:
                odometers.append(o)

    if len(voltages) < 2:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="CSV must contain at least 2 valid numeric voltage/current rows.",
        )

    v_arr = np.asarray(voltages, dtype=np.float64)
    i_arr = np.asarray(currents, dtype=np.float64)

    power_kw = np.abs(v_arr * i_arr) / 1000.0
    c_rates = power_kw / nominal_kwh
    peak_c_rate = round(float(np.max(c_rates)), 3)

    avg_pack_temp_c = round(float(np.mean(temps)), 1) if temps else 26.0

    # Estimate internal resistance R = -dV / dI across dynamic load steps (|dI| >= 5 A)
    dv = np.diff(v_arr)
    di = np.diff(i_arr)
    step_mask = np.abs(di) >= 5.0
    if np.any(step_mask):
        # Discharge convention (+I drops V -> -dV/dI > 0); support inverted current sign safely
        r_samples_ohm = np.abs(dv[step_mask] / di[step_mask])
        valid_r = r_samples_ohm[(r_samples_ohm > 0.005) & (r_samples_ohm < 0.6)]
        if len(valid_r) > 0:
            internal_resistance_mohm = round(float(np.median(valid_r)) * 1000.0, 2)
        else:
            internal_resistance_mohm = BASE_RESISTANCE_MOHM_BY_CHEM[chemistry]
    else:
        internal_resistance_mohm = BASE_RESISTANCE_MOHM_BY_CHEM[chemistry]

    # Infer DC fast-charge exposure from high-power charging samples or sustained high C-rate stress
    charging_mask = i_arr < -15.0  # negative current = charging into battery
    if np.any(charging_mask):
        fast_charge_mask = charging_mask & (power_kw >= 20.0)
        fast_share = float(np.sum(fast_charge_mask) / np.sum(charging_mask)) * 100.0
        inferred_dc_pct = round(min(100.0, max(5.0, fast_share)), 1)
    else:
        # Drive-only log: infer stress proxy from peak C-rate and resistance growth
        inferred_dc_pct = round(min(90.0, max(10.0, peak_c_rate * 22.0)), 1)

    observed_odometer_km = int(round(max(odometers))) if odometers else 35_000
    observed_odometer_km = max(0, min(500_000, observed_odometer_km))

    soc_span_pct = round(float(max(socs) - min(socs)), 1) if socs else 0.0
    max_observed_soc = float(max(socs)) if socs else 85.0
    inferred_charge_limit = round(min(100.0, max(50.0, max(80.0, max_observed_soc))), 1)

    resolved_climate = climate_zone or map_weather_to_climate_zone(avg_pack_temp_c, 50.0)

    specs = VehicleSpecs(
        name=vehicle_name,
        chemistry=chemistry,
        nominal_kwh=nominal_kwh,
        rated_range_km=rated_range_km,
        pack_replacement_cost=pack_replacement_cost,
    )

    eval_request = EvaluationRequest(
        vehicle_specs=specs,
        vehicle_age_years=vehicle_age_years,
        odometer_km=observed_odometer_km,
        dc_fast_charge_pct=inferred_dc_pct,
        avg_charge_limit_pct=inferred_charge_limit,
        climate_zone=resolved_climate,
        avg_ambient_temp_c=avg_pack_temp_c,
        asking_price=asking_price,
    )
    evaluation = evaluate_battery(eval_request)

    summary = CsvTelemetrySessionSummary(
        rows_parsed=len(voltages),
        peak_c_rate=peak_c_rate,
        avg_pack_temp_c=avg_pack_temp_c,
        internal_resistance_mohm=internal_resistance_mohm,
        inferred_dc_fast_charge_pct=inferred_dc_pct,
        observed_odometer_km=observed_odometer_km,
        soc_span_pct=soc_span_pct,
    )

    return CsvTelemetryParseResponse(
        session_metrics=summary,
        evaluation_request=eval_request,
        evaluation=evaluation,
    )
