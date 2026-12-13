"""Real-time city weather and EV thermal zone lookup via Open-Meteo."""

from __future__ import annotations

import logging
from typing import Final

import httpx
from fastapi import APIRouter, HTTPException, Query, status

from app.core.valuation import compute_hvac_load_penalty
from app.schemas.battery import ClimateZone, WeatherLookupResponse

logger = logging.getLogger("app.weather")

router = APIRouter(prefix="/api/v1", tags=["weather"])

OPEN_METEO_GEOCODING_URL: Final[str] = "https://geocoding-api.open-meteo.com/v1/search"
OPEN_METEO_FORECAST_URL: Final[str] = "https://api.open-meteo.com/v1/forecast"
REQUEST_TIMEOUT_SECONDS: Final[float] = 4.0

OFFLINE_CITY_FALLBACKS: Final[dict[str, tuple[str, float, float]]] = {
    "bengaluru": ("India", 26.5, 62.0),
    "bangalore": ("India", 26.5, 62.0),
    "mumbai": ("India", 31.5, 76.0),
    "delhi": ("India", 36.0, 34.0),
    "new delhi": ("India", 36.0, 34.0),
    "chennai": ("India", 33.5, 72.0),
    "jaipur": ("India", 38.5, 26.0),
    "pune": ("India", 27.5, 52.0),
    "san francisco": ("United States", 17.0, 68.0),
    "phoenix": ("United States", 39.0, 18.0),
    "oslo": ("Norway", 3.5, 74.0),
    "london": ("United Kingdom", 14.5, 72.0),
}


def map_weather_to_climate_zone(temperature_c: float, humidity_pct: float) -> ClimateZone:
    """Map ambient temperature and relative humidity to EV thermal climate zone."""
    if temperature_c < 10.0:
        return "cold"
    if temperature_c <= 28.0:
        return "temperate"
    if humidity_pct >= 60.0:
        return "hot_humid"
    return "hot_arid"


def compute_hvac_range_penalty_pct(temperature_c: float, climate_zone: ClimateZone) -> float:
    """Convert fractional HVAC energy load penalty into estimated % driving range loss."""
    hvac_load = compute_hvac_load_penalty(temperature_c, climate_zone)
    range_loss_frac = 1.0 - (1.0 / (1.0 + hvac_load))
    return round(range_loss_frac * 100.0, 1)


def _build_fallback_weather(city: str) -> WeatherLookupResponse:
    normalized = city.strip().lower()
    country, temp_c, humidity_pct = OFFLINE_CITY_FALLBACKS.get(
        normalized, ("Offline Fallback", 24.0, 52.0)
    )
    zone = map_weather_to_climate_zone(temp_c, humidity_pct)
    penalty_pct = compute_hvac_range_penalty_pct(temp_c, zone)
    return WeatherLookupResponse(
        city=city.strip().title(),
        country=country,
        temperature_c=temp_c,
        humidity_pct=humidity_pct,
        climate_zone=zone,
        estimated_hvac_range_penalty_pct=penalty_pct,
        source="fallback",
    )


@router.get("/weather", response_model=WeatherLookupResponse)
async def lookup_city_weather(
    city: str = Query(..., min_length=1, max_length=120, description="City name to geocode and inspect"),
) -> WeatherLookupResponse:
    """
    Query Open-Meteo Geocoding and Current Weather APIs for a city, auto-map EV
    climate_zone, and estimate HVAC range penalty %, with graceful offline fallback.
    """
    cleaned_city = city.strip()
    if not cleaned_city:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Query parameter 'city' must not be empty.",
        )

    try:
        async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT_SECONDS) as client:
            geo_resp = await client.get(
                OPEN_METEO_GEOCODING_URL,
                params={"name": cleaned_city, "count": 1, "language": "en", "format": "json"},
            )
            geo_resp.raise_for_status()
            geo_data = geo_resp.json()

            results = geo_data.get("results") or []
            if not results:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"City '{cleaned_city}' not found in Open-Meteo geocoding index.",
                )

            loc = results[0]
            latitude = float(loc["latitude"])
            longitude = float(loc["longitude"])
            resolved_city = str(loc.get("name") or cleaned_city)
            resolved_country = str(loc.get("country") or "Unknown")

            weather_resp = await client.get(
                OPEN_METEO_FORECAST_URL,
                params={
                    "latitude": latitude,
                    "longitude": longitude,
                    "current": "temperature_2m,relative_humidity_2m",
                },
            )
            weather_resp.raise_for_status()
            weather_data = weather_resp.json()

        current = weather_data["current"]
        temperature_c = round(float(current["temperature_2m"]), 1)
        humidity_pct = round(float(current["relative_humidity_2m"]), 1)
        climate_zone = map_weather_to_climate_zone(temperature_c, humidity_pct)
        penalty_pct = compute_hvac_range_penalty_pct(temperature_c, climate_zone)

        return WeatherLookupResponse(
            city=resolved_city,
            country=resolved_country,
            temperature_c=temperature_c,
            humidity_pct=humidity_pct,
            climate_zone=climate_zone,
            estimated_hvac_range_penalty_pct=penalty_pct,
            source="open-meteo",
        )
    except HTTPException:
        raise
    except (httpx.TimeoutException, httpx.HTTPError, KeyError, ValueError) as exc:
        logger.warning(
            "Open-Meteo weather lookup failed for city='%s' (%s); serving graceful fallback.",
            cleaned_city,
            exc,
        )
        return _build_fallback_weather(cleaned_city)
