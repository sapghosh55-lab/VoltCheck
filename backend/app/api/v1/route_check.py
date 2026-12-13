"""Point-to-point route & elevation feasibility via Open-Meteo Geocoding, OSRM, and Open-Meteo Elevation."""

from __future__ import annotations

import asyncio
import logging
import math
from typing import Any, Final

import httpx
import numpy as np
from fastapi import APIRouter, HTTPException, status

from app.api.v1.weather import map_weather_to_climate_zone
from app.core.valuation import compute_hvac_load_penalty
from app.schemas.battery import ElevationPoint, RouteCheckRequest, RouteCheckResponse

logger = logging.getLogger("app.route_check")

router = APIRouter(prefix="/api/v1", tags=["route"])

OPEN_METEO_GEOCODING_URL: Final[str] = "https://geocoding-api.open-meteo.com/v1/search"
OSRM_ROUTE_URL: Final[str] = "https://router.project-osrm.org/route/v1/driving"
OPEN_METEO_ELEVATION_URL: Final[str] = "https://api.open-meteo.com/v1/elevation"
TIMEOUT_SECONDS: Final[float] = 6.0

BASE_CURB_MASS_KG: Final[float] = 1_750.0
PASSENGER_MASS_KG: Final[float] = 75.0
GRAVITY_M_S2: Final[float] = 9.80665
JOULES_PER_KWH: Final[float] = 3_600_000.0
ELEVATION_SAMPLES: Final[int] = 20

OFFLINE_COORDS: Final[dict[str, tuple[str, float, float, float]]] = {
    "bengaluru": ("Bengaluru, India", 12.9716, 77.5946, 920.0),
    "bangalore": ("Bengaluru, India", 12.9716, 77.5946, 920.0),
    "mysuru": ("Mysuru, India", 12.2958, 76.6394, 763.0),
    "mysore": ("Mysuru, India", 12.2958, 76.6394, 763.0),
    "mumbai": ("Mumbai, India", 19.0760, 72.8777, 14.0),
    "pune": ("Pune, India", 18.5204, 73.8567, 560.0),
    "lonavala": ("Lonavala, India", 18.7557, 73.4091, 624.0),
    "delhi": ("Delhi, India", 28.6139, 77.2090, 216.0),
    "jaipur": ("Jaipur, India", 26.9124, 75.7873, 431.0),
    "chennai": ("Chennai, India", 13.0827, 80.2707, 6.0),
    "kolkata": ("Kolkata, India", 22.5726, 88.3639, 9.0),
    "san francisco": ("San Francisco, USA", 37.7749, -122.4194, 16.0),
    "los angeles": ("Los Angeles, USA", 34.0522, -118.2437, 89.0),
    "oslo": ("Oslo, Norway", 59.9139, 10.7522, 23.0),
}


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _compute_route_energy(
    *,
    distance_km: float,
    elevations_m: list[float],
    request: RouteCheckRequest,
) -> tuple[float, float, list[ElevationPoint], float, bool]:
    """Compute elevation profile, positive climb, physics-informed kWh, and arrival SoC."""
    sample_kms = np.linspace(0.0, distance_km, len(elevations_m))
    profile = [
        ElevationPoint(km=round(float(km), 1), elevation_m=round(float(elev), 1))
        for km, elev in zip(sample_kms, elevations_m, strict=True)
    ]

    diffs = np.diff(np.asarray(elevations_m, dtype=np.float64))
    elevation_gain_m = float(np.sum(np.maximum(0.0, diffs)))
    elevation_loss_m = float(np.sum(np.maximum(0.0, -diffs)))

    total_mass_kg = BASE_CURB_MASS_KG + request.passenger_count * PASSENGER_MASS_KG
    passenger_load_factor = 1.0 + (request.passenger_count - 1) * 0.025

    climate_zone = map_weather_to_climate_zone(request.ambient_temp_c, 55.0)
    hvac_factor = 1.0 + compute_hvac_load_penalty(request.ambient_temp_c, climate_zone)

    base_drive_kwh = (distance_km * request.efficiency_wh_per_km) / 1000.0
    climb_kwh = (total_mass_kg * GRAVITY_M_S2 * elevation_gain_m) / JOULES_PER_KWH / 0.88
    regen_kwh = (total_mass_kg * GRAVITY_M_S2 * elevation_loss_m) / JOULES_PER_KWH * 0.55

    estimated_energy_kwh = round(
        max(0.4, base_drive_kwh * passenger_load_factor * hvac_factor + climb_kwh - regen_kwh),
        2,
    )
    soc_used_pct = (estimated_energy_kwh / request.usable_kwh) * 100.0
    arrival_soc_pct = round(max(0.0, request.starting_soc_pct - soc_used_pct), 1)
    feasible = arrival_soc_pct >= 10.0

    return (
        round(distance_km, 1),
        round(elevation_gain_m, 1),
        profile,
        estimated_energy_kwh,
        arrival_soc_pct,
        feasible,
    )


async def _geocode_place(client: httpx.AsyncClient, query: str) -> tuple[str, float, float]:
    resp = await client.get(
        OPEN_METEO_GEOCODING_URL,
        params={"name": query, "count": 1, "language": "en", "format": "json"},
    )
    resp.raise_for_status()
    data = resp.json()
    results = data.get("results") or []
    if not results:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Location '{query}' could not be geocoded.",
        )
    top = results[0]
    label = f"{top.get('name', query)}, {top.get('country', '')}".strip(", ")
    return label, float(top["latitude"]), float(top["longitude"])


def _build_fallback_route(request: RouteCheckRequest) -> RouteCheckResponse:
    orig_key = request.origin.strip().lower()
    dest_key = request.destination.strip().lower()

    orig_info = OFFLINE_COORDS.get(orig_key, (request.origin.strip().title(), 12.97, 77.59, 450.0))
    dest_info = OFFLINE_COORDS.get(dest_key, (request.destination.strip().title(), 12.30, 76.64, 760.0))

    straight_km = _haversine_km(orig_info[1], orig_info[2], dest_info[1], dest_info[2])
    distance_km = max(35.0, straight_km * 1.25) if straight_km > 2.0 else 145.0

    t = np.linspace(0.0, 1.0, ELEVATION_SAMPLES)
    elev_arr = orig_info[3] + (dest_info[3] - orig_info[3]) * t + 85.0 * np.sin(t * np.pi * 2.0)
    elevations_m = [round(float(max(5.0, e)), 1) for e in elev_arr]

    dist_km, gain_m, profile, energy_kwh, arrival_soc, feasible = _compute_route_energy(
        distance_km=distance_km,
        elevations_m=elevations_m,
        request=request,
    )
    return RouteCheckResponse(
        origin_label=orig_info[0],
        destination_label=dest_info[0],
        distance_km=dist_km,
        elevation_gain_m=gain_m,
        elevation_profile=profile,
        estimated_energy_kwh=energy_kwh,
        arrival_soc_pct=arrival_soc,
        feasible=feasible,
        source="fallback",
    )


@router.post("/route-check", response_model=RouteCheckResponse)
async def check_route_feasibility(payload: RouteCheckRequest) -> RouteCheckResponse:
    """
    Evaluate EV trip feasibility between origin and destination using Open-Meteo
    Geocoding, OSRM driving geometry, and 20-point Open-Meteo Elevation sampling.
    """
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS) as client:
            (orig_label, orig_lat, orig_lon), (dest_label, dest_lat, dest_lon) = await asyncio.gather(
                _geocode_place(client, payload.origin),
                _geocode_place(client, payload.destination),
            )

            osrm_url = f"{OSRM_ROUTE_URL}/{orig_lon},{orig_lat};{dest_lon},{dest_lat}"
            route_resp = await client.get(
                osrm_url,
                params={"overview": "full", "geometries": "geojson"},
            )
            route_resp.raise_for_status()
            route_data: dict[str, Any] = route_resp.json()
            routes = route_data.get("routes") or []
            if not routes:
                raise ValueError("OSRM returned no driving routes between locations.")

            primary_route = routes[0]
            distance_km = float(primary_route["distance"]) / 1000.0
            coords = primary_route["geometry"]["coordinates"]
            if len(coords) < 2:
                raise ValueError("OSRM polyline geometry contained insufficient coordinates.")

            sample_indices = np.linspace(0, len(coords) - 1, ELEVATION_SAMPLES, dtype=int)
            sampled_coords = [coords[int(idx)] for idx in sample_indices]
            lats_csv = ",".join(f"{pt[1]:.5f}" for pt in sampled_coords)
            lons_csv = ",".join(f"{pt[0]:.5f}" for pt in sampled_coords)

            elev_resp = await client.get(
                OPEN_METEO_ELEVATION_URL,
                params={"latitude": lats_csv, "longitude": lons_csv},
            )
            elev_resp.raise_for_status()
            elev_data = elev_resp.json()
            elevations = [float(val) for val in elev_data["elevation"]]
            if len(elevations) != ELEVATION_SAMPLES:
                raise ValueError("Elevation API returned unexpected sample count.")

        dist_km, gain_m, profile, energy_kwh, arrival_soc, feasible = _compute_route_energy(
            distance_km=distance_km,
            elevations_m=elevations,
            request=payload,
        )
        return RouteCheckResponse(
            origin_label=orig_label,
            destination_label=dest_label,
            distance_km=dist_km,
            elevation_gain_m=gain_m,
            elevation_profile=profile,
            estimated_energy_kwh=energy_kwh,
            arrival_soc_pct=arrival_soc,
            feasible=feasible,
            source="osrm+open-meteo",
        )
    except HTTPException:
        raise
    except (httpx.TimeoutException, httpx.HTTPError, KeyError, ValueError) as exc:
        logger.warning(
            "Route check external lookup failed (%s -> %s): %s; using fallback.",
            payload.origin,
            payload.destination,
            exc,
        )
        return _build_fallback_route(payload)
