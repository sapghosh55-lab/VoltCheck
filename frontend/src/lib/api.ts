import {
  EDGE_COHORT_BENCHMARKS,
  evaluateEdgeFallback,
} from "@/lib/edgeFallbackModel";
import type {
  BatteryChemistry,
  CohortBenchmarksResponse,
  CompareRequest,
  CompareResponse,
  CsvTelemetryParseResponse,
  EVPreset,
  EvaluationRequest,
  EvaluationResponse,
  HealthResponse,
  RouteCheckRequest,
  RouteCheckResponse,
  VehicleSpecs,
  WeatherLookupResponse,
} from "@/types/battery";

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.NEXT_PUBLIC_API_BASE_URL ||
  "http://localhost:8000"
).replace(/\/$/, "");

export const COLD_START_BANNER_DELAY_MS = 2500;
const DEFAULT_REQUEST_TIMEOUT_MS = 12000;
const METADATA_TIMEOUT_MS = 6000;

export class ApiTimeoutError extends Error {
  constructor(message = "Inference request timed out while waiting for backend.") {
    super(message);
    this.name = "ApiTimeoutError";
  }
}

export const FALLBACK_PRESETS: EVPreset[] = [
  {
    vehicle_id: "tata_nexon_ev_lr",
    name: "Tata Nexon EV LR (40.5 kWh)",
    make: "Tata",
    model: "Nexon EV",
    variant: "LR 40.5 kWh",
    chemistry: "LFP",
    nominal_kwh: 40.5,
    rated_range_km: 350,
    efficiency_wh_per_km: 115.71,
    range_standard: "WLTP",
    pack_replacement_cost: 700000,
    estimated_replacement_cost_usd: 8400,
  },
  {
    vehicle_id: "mg_zs_ev",
    name: "MG ZS EV (50.3 kWh)",
    make: "MG",
    model: "ZS EV",
    variant: "50.3 kWh",
    chemistry: "LFP",
    nominal_kwh: 50.3,
    rated_range_km: 440,
    efficiency_wh_per_km: 114.32,
    range_standard: "WLTP",
    pack_replacement_cost: 950000,
    estimated_replacement_cost_usd: 11400,
  },
  {
    vehicle_id: "hyundai_ioniq_5",
    name: "Hyundai Ioniq 5 (72.6 kWh)",
    make: "Hyundai",
    model: "Ioniq 5",
    variant: "72.6 kWh RWD",
    chemistry: "NMC",
    nominal_kwh: 72.6,
    rated_range_km: 481,
    efficiency_wh_per_km: 150.94,
    range_standard: "WLTP",
    pack_replacement_cost: 1650000,
    estimated_replacement_cost_usd: 19800,
  },
  {
    vehicle_id: "tesla_model_3_rwd",
    name: "Tesla Model 3 RWD (60 kWh)",
    make: "Tesla",
    model: "Model 3",
    variant: "RWD 60 kWh",
    chemistry: "LFP",
    nominal_kwh: 60.0,
    rated_range_km: 438,
    efficiency_wh_per_km: 136.99,
    range_standard: "EPA",
    pack_replacement_cost: 1250000,
    estimated_replacement_cost_usd: 15000,
  },
  {
    vehicle_id: "mahindra_xuv400_el",
    name: "Mahindra XUV400 EL (39.4 kWh)",
    make: "Mahindra",
    model: "XUV400",
    variant: "EL 39.4 kWh",
    chemistry: "NMC",
    nominal_kwh: 39.4,
    rated_range_km: 345,
    efficiency_wh_per_km: 114.2,
    range_standard: "WLTP",
    pack_replacement_cost: 680000,
    estimated_replacement_cost_usd: 8150,
  },
];

export function toVehicleSpecs(preset: VehicleSpecs): VehicleSpecs {
  return {
    name: preset.name,
    chemistry: preset.chemistry,
    nominal_kwh: preset.nominal_kwh,
    rated_range_km: preset.rated_range_km,
    efficiency_wh_per_km:
      preset.efficiency_wh_per_km ??
      Number(((preset.nominal_kwh * 1000) / preset.rated_range_km).toFixed(2)),
    pack_replacement_cost: preset.pack_replacement_cost,
  };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  callerSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;

  const timeoutId = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) {
      window.clearTimeout(timeoutId);
      throw new DOMException("Aborted", "AbortError");
    }
    callerSignal.addEventListener("abort", onCallerAbort, { once: true });
  }

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err: unknown) {
    if (timedOut) {
      throw new ApiTimeoutError();
    }
    throw err;
  } finally {
    window.clearTimeout(timeoutId);
    callerSignal?.removeEventListener("abort", onCallerAbort);
  }
}

async function handleJsonResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Request failed with status ${res.status}`;
    try {
      const errBody = (await res.json()) as { detail?: unknown };
      if (typeof errBody.detail === "string") {
        message = errBody.detail;
      }
    } catch {
      // Ignore JSON parsing failure on non-JSON error responses
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const res = await fetchWithTimeout(
    `${API_BASE_URL}/health`,
    { cache: "no-store" },
    METADATA_TIMEOUT_MS,
    signal
  );
  return handleJsonResponse<HealthResponse>(res);
}

export async function fetchPresets(signal?: AbortSignal): Promise<EVPreset[]> {
  const res = await fetchWithTimeout(
    `${API_BASE_URL}/api/v1/presets`,
    { cache: "no-store" },
    METADATA_TIMEOUT_MS,
    signal
  );
  return handleJsonResponse<EVPreset[]>(res);
}

export async function fetchCityWeather(
  city: string,
  signal?: AbortSignal
): Promise<WeatherLookupResponse> {
  const res = await fetchWithTimeout(
    `${API_BASE_URL}/api/v1/weather?city=${encodeURIComponent(city)}`,
    { cache: "no-store" },
    METADATA_TIMEOUT_MS,
    signal
  );
  return handleJsonResponse<WeatherLookupResponse>(res);
}

export interface CsvUploadOptions {
  specs: VehicleSpecs;
  vehicle_age_years: number;
  climate_zone?: string;
  asking_price?: number | null;
}

export async function parseTelemetryCsv(
  file: File,
  options: CsvUploadOptions,
  signal?: AbortSignal
): Promise<CsvTelemetryParseResponse> {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("vehicle_name", options.specs.name);
  formData.append("chemistry", options.specs.chemistry);
  formData.append("nominal_kwh", String(options.specs.nominal_kwh));
  formData.append("rated_range_km", String(options.specs.rated_range_km));
  formData.append("pack_replacement_cost", String(options.specs.pack_replacement_cost));
  formData.append("vehicle_age_years", String(options.vehicle_age_years));
  if (options.climate_zone) {
    formData.append("climate_zone", options.climate_zone);
  }
  if (options.asking_price !== undefined && options.asking_price !== null) {
    formData.append("asking_price", String(options.asking_price));
  }

  const res = await fetchWithTimeout(
    `${API_BASE_URL}/api/v1/telemetry/parse-csv`,
    {
      method: "POST",
      body: formData,
    },
    DEFAULT_REQUEST_TIMEOUT_MS,
    signal
  );
  return handleJsonResponse<CsvTelemetryParseResponse>(res);
}

export async function evaluateBattery(
  payload: EvaluationRequest,
  signal?: AbortSignal,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS
): Promise<EvaluationResponse> {
  const res = await fetchWithTimeout(
    `${API_BASE_URL}/api/v1/evaluate`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...payload,
        vehicle_specs: toVehicleSpecs(payload.vehicle_specs),
      }),
    },
    timeoutMs,
    signal
  );
  return handleJsonResponse<EvaluationResponse>(res);
}

export async function compareListings(
  payload: CompareRequest,
  signal?: AbortSignal,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS
): Promise<CompareResponse> {
  const res = await fetchWithTimeout(
    `${API_BASE_URL}/api/v1/compare`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        listings: payload.listings.map((item) => ({
          ...item,
          vehicle_specs: toVehicleSpecs(item.vehicle_specs),
        })),
      }),
    },
    timeoutMs,
    signal
  );
  return handleJsonResponse<CompareResponse>(res);
}

export async function fetchBenchmarks(
  signal?: AbortSignal
): Promise<CohortBenchmarksResponse> {
  const res = await fetchWithTimeout(
    `${API_BASE_URL}/api/v1/benchmarks`,
    { cache: "force-cache" },
    METADATA_TIMEOUT_MS,
    signal
  );
  return handleJsonResponse<CohortBenchmarksResponse>(res);
}

export async function checkRouteFeasibility(
  payload: RouteCheckRequest,
  signal?: AbortSignal
): Promise<RouteCheckResponse> {
  const res = await fetchWithTimeout(
    `${API_BASE_URL}/api/v1/route-check`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
    DEFAULT_REQUEST_TIMEOUT_MS,
    signal
  );
  return handleJsonResponse<RouteCheckResponse>(res);
}

export function computePeerPercentile(
  sohPct: number,
  chemistry: BatteryChemistry,
  odometerKm: number,
  benchmarks?: CohortBenchmarksResponse | null
): { percentile: number; bracketKm: number; medianSoh: number } {
  const source = benchmarks ?? (EDGE_COHORT_BENCHMARKS as unknown as CohortBenchmarksResponse);
  const chemKey = chemistry === "LFP" ? "LFP" : "NMC";
  const curve = source.curves[chemKey] ?? source.curves["NMC"];
  const clampedKm = Math.max(0, Math.min(250000, odometerKm));
  const nearest = curve.reduce((best, curr) =>
    Math.abs(curr.odometer_km - clampedKm) < Math.abs(best.odometer_km - clampedKm)
      ? curr
      : best
  );

  // Piecewise linear percentile interpolation across p10, p25, p50, p75, p90
  const anchors: [number, number][] = [
    [nearest.p10, 10],
    [nearest.p25, 25],
    [nearest.p50, 50],
    [nearest.p75, 75],
    [nearest.p90, 90],
  ];

  let pct = 50;
  if (sohPct <= anchors[0][0]) {
    pct = Math.max(1, Math.round(10 - (anchors[0][0] - sohPct) * 2));
  } else if (sohPct >= anchors[4][0]) {
    pct = Math.min(99, Math.round(90 + (sohPct - anchors[4][0]) * 2));
  } else {
    for (let i = 0; i < anchors.length - 1; i++) {
      const [s0, p0] = anchors[i];
      const [s1, p1] = anchors[i + 1];
      if (sohPct >= s0 && sohPct <= s1) {
        const ratio = s1 === s0 ? 0.5 : (sohPct - s0) / (s1 - s0);
        pct = Math.round(p0 + ratio * (p1 - p0));
        break;
      }
    }
  }

  return {
    percentile: pct,
    bracketKm: nearest.odometer_km,
    medianSoh: nearest.p50,
  };
}

/**
 * Deterministic <2ms LightGBM Edge fallback estimator exported from `train.py`.
 */
export function estimateBatteryLocally(
  request: EvaluationRequest
): EvaluationResponse {
  return evaluateEdgeFallback(request);
}
