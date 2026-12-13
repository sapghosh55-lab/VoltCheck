"""API, schema validation, weather, SSE telemetry, CSV parsing, and latency tests."""

import json
import time
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.presets import EV_PRESETS
from app.main import app


def _preset_specs_payload(vehicle_id: str) -> dict[str, Any]:
    return EV_PRESETS[vehicle_id].model_dump(
        include={
            "name",
            "chemistry",
            "nominal_kwh",
            "rated_range_km",
            "efficiency_wh_per_km",
            "pack_replacement_cost",
        }
    )


def test_health_check_reports_loaded_artifact() -> None:
    with TestClient(app) as client:
        response = client.get("/health")
        assert response.status_code == 200
        body = response.json()
        assert body["status"] == "ok"
        assert body["artifact_loaded"] is True
        assert body["model_version"] == "1.0.0"
        assert "X-Request-ID" in response.headers
        assert "X-Process-Time-Ms" in response.headers


def test_list_presets_uses_unified_vehicle_specs_contract() -> None:
    with TestClient(app) as client:
        response = client.get("/api/v1/presets")
        assert response.status_code == 200
        presets = response.json()
        assert len(presets) == 5
        for item in presets:
            for key in (
                "name",
                "chemistry",
                "nominal_kwh",
                "rated_range_km",
                "efficiency_wh_per_km",
                "pack_replacement_cost",
            ):
                assert key in item

        # Passing a preset item directly as vehicle_specs must work seamlessly
        eval_resp = client.post(
            "/api/v1/evaluate",
            json={
                "vehicle_specs": presets[0],
                "vehicle_age_years": 2.0,
                "odometer_km": 24000,
                "dc_fast_charge_pct": 15.0,
                "avg_charge_limit_pct": 85.0,
                "climate_zone": "temperate",
                "avg_ambient_temp_c": 22.0,
            },
        )
        assert eval_resp.status_code == 200


def test_custom_vehicle_specs_with_auto_efficiency_and_nca() -> None:
    payload = {
        "vehicle_specs": {
            "name": "Custom Long-Range Sedan 82 kWh",
            "chemistry": "NCA",
            "nominal_kwh": 82.0,
            "rated_range_km": 560.0,
            "efficiency_wh_per_km": None,
            "pack_replacement_cost": 1800000.0,
        },
        "vehicle_age_years": 2.0,
        "odometer_km": 32000,
        "dc_fast_charge_pct": 30.0,
        "avg_charge_limit_pct": 85.0,
        "climate_zone": "temperate",
        "avg_ambient_temp_c": 20.0,
        "asking_price": 3800000.0,
    }
    with TestClient(app) as client:
        response = client.post("/api/v1/evaluate", json=payload)
        assert response.status_code == 200
        body = response.json()
        assert 85.0 <= body["predicted_soh_pct"] <= 100.0
        assert body["real_world_range_km"]["combined"] > 350.0


def test_brand_new_vehicle_edge_case() -> None:
    payload = {
        "vehicle_specs": _preset_specs_payload("tata_nexon_ev_lr"),
        "vehicle_age_years": 0.0,
        "odometer_km": 0,
        "dc_fast_charge_pct": 10.0,
        "avg_charge_limit_pct": 80.0,
        "climate_zone": "temperate",
        "avg_ambient_temp_c": 22.0,
    }
    with TestClient(app) as client:
        response = client.post("/api/v1/evaluate", json=payload)
        assert response.status_code == 200
        body = response.json()
        assert 98.5 <= body["predicted_soh_pct"] <= 100.0
        assert body["buyer_verdict"]["rating"] == "Buy"


def test_high_abuse_vehicle_edge_case() -> None:
    payload = {
        "vehicle_specs": _preset_specs_payload("hyundai_ioniq_5"),
        "vehicle_age_years": 7.0,
        "odometer_km": 180000,
        "dc_fast_charge_pct": 90.0,
        "avg_charge_limit_pct": 95.0,
        "climate_zone": "hot_arid",
        "avg_ambient_temp_c": 39.0,
        "asking_price": 2200000.0,
    }
    with TestClient(app) as client:
        response = client.post("/api/v1/evaluate", json=payload)
        assert response.status_code == 200
        body = response.json()
        assert body["predicted_soh_pct"] < 82.0
        assert body["buyer_verdict"]["rating"] in {"Walk Away", "Negotiate"}
        assert body["buyer_verdict"]["adjusted_fair_value_delta"] < 0.0


def test_evaluate_valid_payload_and_latency_under_100ms() -> None:
    payload = {
        "vehicle_specs": _preset_specs_payload("hyundai_ioniq_5"),
        "vehicle_age_years": 3.0,
        "odometer_km": 45000,
        "dc_fast_charge_pct": 65.0,
        "avg_charge_limit_pct": 90.0,
        "climate_zone": "hot_humid",
        "avg_ambient_temp_c": 30.5,
        "asking_price": 3200000.0,
    }
    with TestClient(app) as client:
        warmup = client.post("/api/v1/evaluate", json=payload)
        assert warmup.status_code == 200

        timings_ms: list[float] = []
        for _ in range(5):
            t0 = time.perf_counter_ns()
            response = client.post("/api/v1/evaluate", json=payload)
            elapsed_ms = (time.perf_counter_ns() - t0) / 1_000_000.0
            assert response.status_code == 200
            timings_ms.append(elapsed_ms)

        median_ms = sorted(timings_ms)[len(timings_ms) // 2]
        assert median_ms < 100.0, f"Median /evaluate latency {median_ms:.2f}ms exceeded 100ms"

        body = response.json()
        assert 58.0 <= body["predicted_soh_pct"] <= 100.0
        assert len(body["soh_confidence_interval"]) == 2
        assert set(body["real_world_range_km"].keys()) == {
            "city",
            "highway",
            "combined",
            "extreme_weather",
        }
        assert len(body["degradation_forecast_5yr"]) == 5
        assert len(body["shap_drivers"]) == 5
        assert body["buyer_verdict"]["rating"] in {"Buy", "Negotiate", "Walk Away"}


def test_compare_up_to_three_listings() -> None:
    nexon_specs = _preset_specs_payload("tata_nexon_ev_lr")
    listings = [
        {
            "listing_label": "2023 Nexon Temperate",
            "vehicle_specs": nexon_specs,
            "vehicle_age_years": 1.5,
            "odometer_km": 18000,
            "dc_fast_charge_pct": 15.0,
            "avg_charge_limit_pct": 85.0,
            "climate_zone": "temperate",
            "avg_ambient_temp_c": 22.0,
            "asking_price": 1350000.0,
        },
        {
            "listing_label": "2020 Nexon High DC",
            "vehicle_specs": nexon_specs,
            "vehicle_age_years": 5.0,
            "odometer_km": 120000,
            "dc_fast_charge_pct": 85.0,
            "avg_charge_limit_pct": 98.0,
            "climate_zone": "hot_arid",
            "avg_ambient_temp_c": 39.0,
            "asking_price": 900000.0,
        },
    ]
    with TestClient(app) as client:
        response = client.post("/api/v1/compare", json={"listings": listings})
        assert response.status_code == 200
        body = response.json()
        assert len(body["comparisons"]) == 2
        assert body["recommended_index"] == 0
        assert "2023 Nexon Temperate" in body["comparison_summary"]


def test_compare_rejects_more_than_three_listings() -> None:
    listing = {
        "vehicle_specs": _preset_specs_payload("mg_zs_ev"),
        "vehicle_age_years": 2.0,
        "odometer_km": 25000,
        "dc_fast_charge_pct": 20.0,
        "avg_charge_limit_pct": 85.0,
        "climate_zone": "temperate",
        "avg_ambient_temp_c": 22.0,
    }
    with TestClient(app) as client:
        response = client.post("/api/v1/compare", json={"listings": [listing] * 4})
        assert response.status_code == 422
        body = response.json()
        assert body["error"] == "validation_error"
        assert "request_id" in body


@pytest.mark.parametrize(
    "field,value",
    [
        ("vehicle_age_years", 16.0),
        ("odometer_km", 500_001),
        ("dc_fast_charge_pct", 101.0),
        ("avg_charge_limit_pct", 45.0),
        ("climate_zone", "arctic"),
        ("avg_ambient_temp_c", float("nan")),
    ],
)
def test_evaluate_rejects_out_of_bounds_inputs(field: str, value: object) -> None:
    specs = _preset_specs_payload("tesla_model_3_rwd")
    payload: dict[str, Any] = {
        "vehicle_specs": specs,
        "vehicle_age_years": 2.0,
        "odometer_km": 25000,
        "dc_fast_charge_pct": 20.0,
        "avg_charge_limit_pct": 80.0,
        "climate_zone": "temperate",
        "avg_ambient_temp_c": 21.0,
    }
    payload[field] = value
    with TestClient(app) as client:
        if isinstance(value, float) and value != value:
            raw_json = json.dumps(
                {
                    "vehicle_specs": specs,
                    "vehicle_age_years": 2.0,
                    "odometer_km": 25000,
                    "dc_fast_charge_pct": 20.0,
                    "avg_charge_limit_pct": 80.0,
                    "climate_zone": "temperate",
                    "avg_ambient_temp_c": None,
                }
            )
            response = client.post(
                "/api/v1/evaluate",
                content=raw_json,
                headers={"Content-Type": "application/json"},
            )
        else:
            response = client.post("/api/v1/evaluate", json=payload)
        assert response.status_code == 422
        assert response.json()["error"] == "validation_error"


def test_weather_lookup_maps_open_meteo_response(monkeypatch: pytest.MonkeyPatch) -> None:
    class MockResponse:
        def __init__(self, data: dict[str, Any]) -> None:
            self._data = data

        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict[str, Any]:
            return self._data

    class MockAsyncClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> "MockAsyncClient":
            return self

        async def __aexit__(self, *args: Any) -> None:
            return None

        async def get(self, url: str, params: dict[str, Any] | None = None) -> MockResponse:
            if "geocoding-api" in url:
                return MockResponse(
                    {
                        "results": [
                            {
                                "name": "Mumbai",
                                "country": "India",
                                "latitude": 19.07,
                                "longitude": 72.87,
                            }
                        ]
                    }
                )
            return MockResponse(
                {"current": {"temperature_2m": 32.4, "relative_humidity_2m": 74.0}}
            )

    monkeypatch.setattr("app.api.v1.weather.httpx.AsyncClient", MockAsyncClient)

    with TestClient(app) as client:
        response = client.get("/api/v1/weather", params={"city": "Mumbai"})
        assert response.status_code == 200
        body = response.json()
        assert body["city"] == "Mumbai"
        assert body["country"] == "India"
        assert body["climate_zone"] == "hot_humid"
        assert body["estimated_hvac_range_penalty_pct"] > 0.0
        assert body["source"] == "open-meteo"


def test_weather_lookup_graceful_fallback_on_timeout(monkeypatch: pytest.MonkeyPatch) -> None:
    class TimeoutAsyncClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> "TimeoutAsyncClient":
            return self

        async def __aexit__(self, *args: Any) -> None:
            return None

        async def get(self, url: str, params: dict[str, Any] | None = None) -> Any:
            raise httpx.ReadTimeout("Simulated Open-Meteo timeout")

    monkeypatch.setattr("app.api.v1.weather.httpx.AsyncClient", TimeoutAsyncClient)

    with TestClient(app) as client:
        response = client.get("/api/v1/weather", params={"city": "Jaipur"})
        assert response.status_code == 200
        body = response.json()
        assert body["city"] == "Jaipur"
        assert body["climate_zone"] == "hot_arid"
        assert body["source"] == "fallback"


def test_telemetry_sse_stream_emits_valid_bms_frames() -> None:
    with TestClient(app) as client:
        with client.stream(
            "GET",
            "/api/v1/telemetry/stream",
            params={
                "nominal_kwh": 40.5,
                "chemistry": "NMC",
                "base_soh": 79.0,
                "interval_s": 0.05,
                "max_events": 3,
            },
        ) as resp:
            assert resp.status_code == 200
            assert "text/event-stream" in resp.headers["content-type"]
            events = [
                json.loads(line.removeprefix("data: "))
                for line in resp.iter_lines()
                if line.startswith("data: ")
            ]

        assert len(events) == 3
        expected_keys = {
            "timestamp",
            "pack_voltage_v",
            "pack_current_a",
            "c_rate",
            "soc_pct",
            "max_cell_temp_c",
            "min_cell_temp_c",
            "cell_voltage_delta_mv",
            "internal_resistance_mohm",
            "live_soh_estimate_pct",
        }
        for frame in events:
            assert set(frame.keys()) == expected_keys
            # Below 82% base_soh, cell imbalance delta should widen > 25mV
            assert frame["cell_voltage_delta_mv"] > 25.0


def test_telemetry_parse_csv_obd_log() -> None:
    csv_content = "\n".join(
        [
            "Timestamp,SOC (%),HV Battery Voltage (V),HV Battery Current (A),HV Battery Temp (°C),Odometer (km)",
            "2026-12-01T10:00:00Z,82.0,368.4,12.0,31.0,42100",
            "2026-12-01T10:00:05Z,81.8,363.2,82.0,31.5,42101",
            "2026-12-01T10:00:10Z,81.7,370.1,-35.0,31.8,42101",
            "2026-12-01T10:00:15Z,81.5,361.8,95.0,32.2,42102",
        ]
    )
    with TestClient(app) as client:
        response = client.post(
            "/api/v1/telemetry/parse-csv",
            files={"file": ("car_scanner_log.csv", csv_content.encode("utf-8"), "text/csv")},
            data={
                "vehicle_name": "Tata Nexon EV LR",
                "chemistry": "LFP",
                "nominal_kwh": "40.5",
                "rated_range_km": "350",
                "pack_replacement_cost": "700000",
                "vehicle_age_years": "3.5",
            },
        )
        assert response.status_code == 200
        body = response.json()
        metrics = body["session_metrics"]
        assert metrics["rows_parsed"] == 4
        assert metrics["peak_c_rate"] > 0.5
        assert metrics["internal_resistance_mohm"] > 0.0
        assert metrics["observed_odometer_km"] == 42102
        assert body["evaluation_request"]["vehicle_specs"]["name"] == "Tata Nexon EV LR"
        assert 58.0 <= body["evaluation"]["predicted_soh_pct"] <= 100.0


def test_benchmarks_endpoint_returns_cohort_percentiles() -> None:
    with TestClient(app) as client:
        response = client.get("/api/v1/benchmarks")
        assert response.status_code == 200
        body = response.json()
        assert body["step_km"] == 10_000
        assert body["brackets_km"][0] == 0
        assert body["brackets_km"][-1] == 250_000
        assert len(body["brackets_km"]) == 26
        assert set(body["curves"].keys()) == {"LFP", "NMC"}
        for point in body["curves"]["LFP"]:
            assert point["p10"] <= point["p25"] <= point["p50"] <= point["p75"] <= point["p90"]


def test_route_check_with_mocked_osrm_and_elevation(monkeypatch: pytest.MonkeyPatch) -> None:
    coords = [[77.59 + i * 0.01, 12.97 - i * 0.01] for i in range(40)]
    elevs = [920.0 + i * 15.0 for i in range(20)]

    class MockResponse:
        def __init__(self, data: dict[str, Any]) -> None:
            self._data = data

        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict[str, Any]:
            return self._data

    class MockAsyncClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> "MockAsyncClient":
            return self

        async def __aexit__(self, *args: Any) -> None:
            return None

        async def get(self, url: str, params: dict[str, Any] | None = None) -> MockResponse:
            if "geocoding-api" in url:
                name = (params or {}).get("name", "")
                if "Bengaluru" in name:
                    return MockResponse(
                        {"results": [{"name": "Bengaluru", "country": "India", "latitude": 12.97, "longitude": 77.59}]}
                    )
                return MockResponse(
                    {"results": [{"name": "Mysuru", "country": "India", "latitude": 12.30, "longitude": 76.64}]}
                )
            if "router.project-osrm.org" in url:
                return MockResponse(
                    {"routes": [{"distance": 144_500.0, "geometry": {"coordinates": coords}}]}
                )
            return MockResponse({"elevation": elevs})

    monkeypatch.setattr("app.api.v1.route_check.httpx.AsyncClient", MockAsyncClient)

    with TestClient(app) as client:
        response = client.post(
            "/api/v1/route-check",
            json={
                "origin": "Bengaluru",
                "destination": "Mysuru",
                "usable_kwh": 35.0,
                "efficiency_wh_per_km": 120.0,
                "ambient_temp_c": 26.0,
                "passenger_count": 3,
            },
        )
        assert response.status_code == 200
        body = response.json()
        assert body["source"] == "osrm+open-meteo"
        assert body["distance_km"] == 144.5
        assert len(body["elevation_profile"]) == 20
        assert body["elevation_gain_m"] > 0.0
        assert body["feasible"] is True
        assert body["arrival_soc_pct"] > 10.0


def test_route_check_graceful_fallback_on_timeout(monkeypatch: pytest.MonkeyPatch) -> None:
    class TimeoutClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> "TimeoutClient":
            return self

        async def __aexit__(self, *args: Any) -> None:
            return None

        async def get(self, url: str, params: dict[str, Any] | None = None) -> Any:
            raise httpx.ReadTimeout("Simulated OSRM timeout")

    monkeypatch.setattr("app.api.v1.route_check.httpx.AsyncClient", TimeoutClient)

    with TestClient(app) as client:
        response = client.post(
            "/api/v1/route-check",
            json={
                "origin": "Mumbai",
                "destination": "Pune",
                "usable_kwh": 36.0,
                "efficiency_wh_per_km": 125.0,
                "ambient_temp_c": 31.0,
                "passenger_count": 2,
            },
        )
        assert response.status_code == 200
        body = response.json()
        assert body["source"] == "fallback"
        assert len(body["elevation_profile"]) == 20
        assert body["distance_km"] > 100.0
