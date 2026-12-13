/**
 * TypeScript interfaces mirroring `backend/app/schemas/battery.py`
 * and `backend/app/core/presets.py`.
 */

export type ClimateZone = "temperate" | "hot_humid" | "hot_arid" | "cold";

export type BuyerRating = "Buy" | "Negotiate" | "Walk Away";

export type PackReplacementRisk = "Low" | "Moderate" | "High";

export type BatteryChemistry = "LFP" | "NMC" | "NCA";

export type RangeStandard = "WLTP" | "EPA";

export interface VehicleSpecs {
  name: string;
  chemistry: BatteryChemistry;
  nominal_kwh: number;
  rated_range_km: number;
  efficiency_wh_per_km?: number | null;
  pack_replacement_cost: number;
}

export interface EVPreset extends VehicleSpecs {
  vehicle_id: string;
  make: string;
  model: string;
  variant: string;
  range_standard: RangeStandard;
  estimated_replacement_cost_usd: number;
}

export interface EvaluationRequest {
  /** Unified preset or custom EV pack specification */
  vehicle_specs: VehicleSpecs;
  /** Vehicle age in years (0-15) */
  vehicle_age_years: number;
  /** Odometer reading in km (0-500,000) */
  odometer_km: number;
  /** Percentage of charging sessions using DC fast charging (0-100) */
  dc_fast_charge_pct: number;
  /** Typical daily state-of-charge target limit (50-100) */
  avg_charge_limit_pct: number;
  /** Primary operating climate zone */
  climate_zone: ClimateZone;
  /** Average ambient operating temperature in Celsius */
  avg_ambient_temp_c: number;
  /** Optional seller asking price in local currency */
  asking_price?: number | null;
}

export interface RealWorldRangeKm {
  city: number;
  highway: number;
  combined: number;
  extreme_weather: number;
}

export interface DegradationForecastPoint {
  year: number;
  current_habit_soh: number;
  optimal_habit_soh: number;
}

export interface ShapDriver {
  feature: string;
  impact_pct: number;
  explanation: string;
}

export interface BuyerVerdict {
  rating: BuyerRating;
  estimated_pack_replacement_risk: PackReplacementRisk;
  adjusted_fair_value_delta: number;
  summary: string;
}

export interface EvaluationResponse {
  predicted_soh_pct: number;
  soh_confidence_interval: [number, number];
  estimated_usable_kwh: number;
  real_world_range_km: RealWorldRangeKm;
  degradation_forecast_5yr: DegradationForecastPoint[];
  shap_drivers: ShapDriver[];
  buyer_verdict: BuyerVerdict;
}

export interface CompareListingInput extends EvaluationRequest {
  listing_label?: string | null;
}

export interface CompareRequest {
  listings: CompareListingInput[];
}

export interface CompareListingResult {
  listing_index: number;
  listing_label: string;
  vehicle_name: string;
  chemistry: BatteryChemistry;
  nominal_kwh: number;
  asking_price?: number | null;
  evaluation: EvaluationResponse;
}

export interface CompareResponse {
  comparisons: CompareListingResult[];
  recommended_index: number;
  comparison_summary: string;
}

export interface HealthResponse {
  status: "ok" | "degraded";
  environment: string;
  model_version: string;
  artifact_loaded: boolean;
  artifact_path: string;
}

export interface WeatherLookupResponse {
  city: string;
  country: string;
  temperature_c: number;
  humidity_pct: number;
  climate_zone: ClimateZone;
  estimated_hvac_range_penalty_pct: number;
  source: "open-meteo" | "fallback";
}

export interface TelemetryFrame {
  timestamp: string;
  pack_voltage_v: number;
  pack_current_a: number;
  c_rate: number;
  soc_pct: number;
  max_cell_temp_c: number;
  min_cell_temp_c: number;
  cell_voltage_delta_mv: number;
  internal_resistance_mohm: number;
  live_soh_estimate_pct: number;
}

export interface CsvTelemetrySessionSummary {
  rows_parsed: number;
  peak_c_rate: number;
  avg_pack_temp_c: number;
  internal_resistance_mohm: number;
  inferred_dc_fast_charge_pct: number;
  observed_odometer_km: number;
  soc_span_pct: number;
}

export interface CsvTelemetryParseResponse {
  session_metrics: CsvTelemetrySessionSummary;
  evaluation_request: EvaluationRequest;
  evaluation: EvaluationResponse;
}

export interface CohortPercentilePoint {
  odometer_km: number;
  sample_count: number;
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
}

export interface CohortBenchmarksResponse {
  brackets_km: number[];
  step_km: number;
  curves: Record<string, CohortPercentilePoint[]>;
}

export interface ElevationPoint {
  km: number;
  elevation_m: number;
}

export interface RouteCheckRequest {
  origin: string;
  destination: string;
  usable_kwh: number;
  efficiency_wh_per_km: number;
  ambient_temp_c: number;
  passenger_count: number;
  starting_soc_pct?: number;
}

export interface RouteCheckResponse {
  origin_label: string;
  destination_label: string;
  distance_km: number;
  elevation_gain_m: number;
  elevation_profile: ElevationPoint[];
  estimated_energy_kwh: number;
  arrival_soc_pct: number;
  feasible: boolean;
  source: "osrm+open-meteo" | "fallback";
}
