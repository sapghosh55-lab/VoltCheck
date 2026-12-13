"""Strict Pydantic v2 request and response schemas for EV battery evaluation, weather, and telemetry."""

from typing import Literal, Optional
from typing_extensions import TypedDict

from pydantic import BaseModel, ConfigDict, Field, model_validator

ClimateZone = Literal["temperate", "hot_humid", "hot_arid", "cold"]
BuyerRating = Literal["Buy", "Negotiate", "Walk Away"]
PackReplacementRisk = Literal["Low", "Moderate", "High"]
BatteryChemistry = Literal["LFP", "NMC", "NCA"]


class VehicleSpecs(BaseModel):
    """Unified EV pack and drivetrain specification for both presets and custom vehicles."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    name: str = Field(..., min_length=1, max_length=120, description="Vehicle display name")
    chemistry: BatteryChemistry = Field(..., description="Battery cathode chemistry (LFP, NMC, or NCA)")
    nominal_kwh: float = Field(..., ge=10.0, le=200.0, description="Nominal pack energy capacity in kWh")
    rated_range_km: float = Field(..., ge=50.0, le=1000.0, description="Official WLTP/EPA rated range in km")
    efficiency_wh_per_km: Optional[float] = Field(
        default=None,
        gt=0.0,
        le=600.0,
        allow_inf_nan=False,
        description="Baseline drivetrain efficiency in Wh/km (auto-computed if omitted)",
    )
    pack_replacement_cost: float = Field(
        ..., gt=0.0, allow_inf_nan=False, description="Estimated pack replacement cost in local currency (INR)"
    )

    @model_validator(mode="after")
    def populate_default_efficiency(self) -> "VehicleSpecs":
        """Auto-compute efficiency_wh_per_km = (nominal_kwh * 1000) / rated_range_km if None."""
        if self.efficiency_wh_per_km is None:
            computed = round((self.nominal_kwh * 1000.0) / self.rated_range_km, 2)
            object.__setattr__(self, "efficiency_wh_per_km", computed)
        return self


class EvaluationRequest(BaseModel):
    """Input vehicle specifications, usage profile, and environment for battery evaluation."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    vehicle_specs: VehicleSpecs = Field(..., description="Preset or custom EV pack specification")
    vehicle_age_years: float = Field(..., ge=0.0, le=15.0, description="Vehicle age in years (0-15)")
    odometer_km: int = Field(..., ge=0, le=500_000, description="Odometer reading in km (0-500,000)")
    dc_fast_charge_pct: float = Field(
        ..., ge=0.0, le=100.0, description="Percentage of charging sessions using DC fast charging (0-100)"
    )
    avg_charge_limit_pct: float = Field(
        ..., ge=50.0, le=100.0, description="Typical daily state-of-charge target limit (50-100%)"
    )
    climate_zone: ClimateZone = Field(..., description="Primary operating climate zone")
    avg_ambient_temp_c: float = Field(
        ..., allow_inf_nan=False, description="Average ambient operating temperature in Celsius"
    )
    asking_price: Optional[float] = Field(
        default=None, ge=0.0, allow_inf_nan=False, description="Optional seller asking price in local currency"
    )


class RealWorldRangeKm(TypedDict):
    """Real-world range breakdown across driving and weather scenarios (in km)."""

    city: float
    highway: float
    combined: float
    extreme_weather: float


class DegradationForecastPoint(BaseModel):
    """Annual State-of-Health projection comparing current vs optimal charging habits."""

    model_config = ConfigDict(extra="forbid")

    year: int = Field(..., ge=0, le=10, description="Forecast horizon offset in years (e.g., 1-5)")
    current_habit_soh: float = Field(..., ge=0.0, le=100.0)
    optimal_habit_soh: float = Field(..., ge=0.0, le=100.0)


class ShapDriver(BaseModel):
    """Feature attribution explaining an upward or downward SoH contribution."""

    model_config = ConfigDict(extra="forbid")

    feature: str = Field(..., min_length=1)
    impact_pct: float = Field(..., allow_inf_nan=False, description="Signed percentage-point SoH impact")
    explanation: str = Field(..., min_length=1)


class BuyerVerdict(BaseModel):
    """Actionable purchase recommendation derived from SoH, pack cost, and asking price."""

    model_config = ConfigDict(extra="forbid")

    rating: BuyerRating
    estimated_pack_replacement_risk: PackReplacementRisk
    adjusted_fair_value_delta: float = Field(
        ..., allow_inf_nan=False, description="Suggested price adjustment relative to asking/baseline value"
    )
    summary: str = Field(..., min_length=1)


class EvaluationResponse(BaseModel):
    """Complete battery health, real-world range, forecast, explainability, and verdict payload."""

    model_config = ConfigDict(extra="forbid")

    predicted_soh_pct: float = Field(..., ge=0.0, le=100.0)
    soh_confidence_interval: tuple[float, float]
    estimated_usable_kwh: float = Field(..., ge=0.0)
    real_world_range_km: RealWorldRangeKm
    degradation_forecast_5yr: list[DegradationForecastPoint]
    shap_drivers: list[ShapDriver]
    buyer_verdict: BuyerVerdict

    @model_validator(mode="after")
    def validate_confidence_interval(self) -> "EvaluationResponse":
        """Ensure confidence interval bounds are ordered and within [0, 100]."""
        lower, upper = self.soh_confidence_interval
        if not (0.0 <= lower <= upper <= 100.0):
            raise ValueError("soh_confidence_interval must satisfy 0.0 <= lower <= upper <= 100.0")
        if not (lower <= self.predicted_soh_pct <= upper):
            raise ValueError("predicted_soh_pct must lie within soh_confidence_interval")
        return self


class CompareListingInput(EvaluationRequest):
    """Single EV listing candidate inside a multi-vehicle comparison request."""

    listing_label: Optional[str] = Field(
        default=None, max_length=120, description="Optional user-friendly label (e.g., '2022 Nexon Red')"
    )


class CompareRequest(BaseModel):
    """Side-by-side comparison request accepting up to 3 used EV listings."""

    model_config = ConfigDict(extra="forbid")

    listings: list[CompareListingInput] = Field(
        ..., min_length=1, max_length=3, description="Between 1 and 3 used EV listings to compare"
    )


class CompareListingResult(BaseModel):
    """Evaluated listing result inside a comparison response."""

    model_config = ConfigDict(extra="forbid")

    listing_index: int = Field(..., ge=0, le=2)
    listing_label: str
    vehicle_name: str
    chemistry: BatteryChemistry
    nominal_kwh: float
    asking_price: Optional[float] = None
    evaluation: EvaluationResponse


class CompareResponse(BaseModel):
    """Side-by-side comparison payload across up to 3 used EV listings."""

    model_config = ConfigDict(extra="forbid")

    comparisons: list[CompareListingResult]
    recommended_index: int = Field(..., ge=0, le=2)
    comparison_summary: str


class HealthResponse(BaseModel):
    """Service health, model artifact readiness, and version status."""

    model_config = ConfigDict(extra="forbid")

    status: Literal["ok", "degraded"]
    environment: str
    model_version: str
    artifact_loaded: bool
    artifact_path: str


class WeatherLookupResponse(BaseModel):
    """Real-time city weather and auto-mapped EV thermal climate classification."""

    model_config = ConfigDict(extra="forbid")

    city: str
    country: str
    temperature_c: float
    humidity_pct: float
    climate_zone: ClimateZone
    estimated_hvac_range_penalty_pct: float
    source: Literal["open-meteo", "fallback"]


class CsvTelemetrySessionSummary(BaseModel):
    """Aggregate BMS metrics extracted from an uploaded OBD-II / Car Scanner CSV log."""

    model_config = ConfigDict(extra="forbid")

    rows_parsed: int = Field(..., ge=1)
    peak_c_rate: float = Field(..., ge=0.0)
    avg_pack_temp_c: float
    internal_resistance_mohm: float = Field(..., ge=0.0)
    inferred_dc_fast_charge_pct: float = Field(..., ge=0.0, le=100.0)
    observed_odometer_km: int = Field(..., ge=0)
    soc_span_pct: float = Field(..., ge=0.0)


class CsvTelemetryParseResponse(BaseModel):
    """Response returned from `/api/v1/telemetry/parse-csv` with pre-filled EvaluationRequest."""

    model_config = ConfigDict(extra="forbid")

    session_metrics: CsvTelemetrySessionSummary
    evaluation_request: EvaluationRequest
    evaluation: EvaluationResponse


class CohortPercentilePoint(BaseModel):
    """SoH percentile distribution for a 10k km odometer cohort bracket."""

    model_config = ConfigDict(extra="forbid")

    odometer_km: int
    sample_count: int
    p10: float
    p25: float
    p50: float
    p75: float
    p90: float


class CohortBenchmarksResponse(BaseModel):
    """Peer cohort SoH percentile curves across mileage brackets for LFP and NMC packs."""

    model_config = ConfigDict(extra="forbid")

    brackets_km: list[int]
    step_km: int
    curves: dict[str, list[CohortPercentilePoint]]


class ElevationPoint(BaseModel):
    """Sampled elevation point along a driving route."""

    model_config = ConfigDict(extra="forbid")

    km: float
    elevation_m: float


class RouteCheckRequest(BaseModel):
    """Point-to-point route and elevation energy feasibility request."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    origin: str = Field(..., min_length=1, max_length=120)
    destination: str = Field(..., min_length=1, max_length=120)
    usable_kwh: float = Field(..., gt=0.0, le=250.0)
    efficiency_wh_per_km: float = Field(..., gt=0.0, le=600.0)
    ambient_temp_c: float = Field(..., allow_inf_nan=False)
    passenger_count: int = Field(..., ge=1, le=5)
    starting_soc_pct: float = Field(default=100.0, ge=10.0, le=100.0)


class RouteCheckResponse(BaseModel):
    """Point-to-point route energy consumption, elevation profile, and feasibility result."""

    model_config = ConfigDict(extra="forbid")

    origin_label: str
    destination_label: str
    distance_km: float
    elevation_gain_m: float
    elevation_profile: list[ElevationPoint]
    estimated_energy_kwh: float
    arrival_soc_pct: float
    feasible: bool
    source: Literal["osrm+open-meteo", "fallback"]
