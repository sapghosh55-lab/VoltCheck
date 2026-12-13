"use client";

import { useEffect, useRef, useState } from "react";
import {
  Activity,
  CloudOff,
  FileBadge2,
  GitCompareArrows,
  Loader2,
  Navigation,
  Pin,
  Sliders,
} from "lucide-react";
import { AddVehicleModal } from "@/components/AddVehicleModal";
import {
  BatteryPassportModal,
  decodePassportToken,
} from "@/components/BatteryPassportModal";
import {
  CompareModalDrawer,
  type PinnedListing,
} from "@/components/CompareModalDrawer";
import { DegradationTrajectoryChart } from "@/components/DegradationTrajectoryChart";
import { InspectionControlRail } from "@/components/InspectionControlRail";
import { LiveTelemetryView } from "@/components/LiveTelemetryView";
import { RealWorldRangeGrid } from "@/components/RealWorldRangeGrid";
import { RoutePlannerCard } from "@/components/RoutePlannerCard";
import { ShapExplainabilityCard } from "@/components/ShapExplainabilityCard";
import { VehicleSelector } from "@/components/VehicleSelector";
import { VerdictHeroCard } from "@/components/VerdictHeroCard";
import { type GarageVehicle, useVehicleGarage } from "@/hooks/useVehicleGarage";
import {
  COLD_START_BANNER_DELAY_MS,
  FALLBACK_PRESETS,
  compareListings,
  estimateBatteryLocally,
  evaluateBattery,
  fetchBenchmarks,
  fetchHealth,
  toVehicleSpecs,
} from "@/lib/api";
import type {
  CohortBenchmarksResponse,
  CompareResponse,
  CsvTelemetryParseResponse,
  EvaluationRequest,
  EvaluationResponse,
  HealthResponse,
  VehicleSpecs,
} from "@/types/battery";

const DEBOUNCE_MS = 150;

const INITIAL_REQUEST: EvaluationRequest = {
  vehicle_specs: toVehicleSpecs(FALLBACK_PRESETS[0]),
  vehicle_age_years: 4.0,
  odometer_km: 42000,
  dc_fast_charge_pct: 15,
  avg_charge_limit_pct: 85,
  climate_zone: "temperate",
  avg_ambient_temp_c: 21,
  asking_price: 1100000,
};

interface UsageScenarioPreset {
  id: string;
  label: string;
  patch: Pick<
    EvaluationRequest,
    | "vehicle_age_years"
    | "odometer_km"
    | "dc_fast_charge_pct"
    | "avg_charge_limit_pct"
    | "climate_zone"
    | "avg_ambient_temp_c"
  >;
}

const USAGE_SCENARIOS: UsageScenarioPreset[] = [
  {
    id: "gentle",
    label: "Gentle Home Charge",
    patch: {
      vehicle_age_years: 2.5,
      odometer_km: 28000,
      dc_fast_charge_pct: 10,
      avg_charge_limit_pct: 80,
      climate_zone: "temperate",
      avg_ambient_temp_c: 21,
    },
  },
  {
    id: "fleet",
    label: "Highway Fleet",
    patch: {
      vehicle_age_years: 4.0,
      odometer_km: 120000,
      dc_fast_charge_pct: 60,
      avg_charge_limit_pct: 90,
      climate_zone: "hot_humid",
      avg_ambient_temp_c: 31,
    },
  },
  {
    id: "abuse",
    label: "Hot-Climate DC Abuse",
    patch: {
      vehicle_age_years: 5.0,
      odometer_km: 140000,
      dc_fast_charge_pct: 90,
      avg_charge_limit_pct: 100,
      climate_zone: "hot_arid",
      avg_ambient_temp_c: 39,
    },
  },
];

export default function HomePage() {
  const {
    vehicles,
    selectedVehicle,
    selectedId,
    selectVehicle,
    addVehicle,
    deleteVehicle,
  } = useVehicleGarage();

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [benchmarks, setBenchmarks] = useState<CohortBenchmarksResponse | null>(null);
  const [request, setRequest] = useState<EvaluationRequest>(INITIAL_REQUEST);
  const [activeScenarioId, setActiveScenarioId] = useState<string | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);

  const [canvasMode, setCanvasMode] = useState<"simulator" | "route" | "telemetry">(
    "simulator"
  );

  const [evaluation, setEvaluation] = useState<EvaluationResponse | null>(null);
  const [isFetching, setIsFetching] = useState(false);
  const [isColdStarting, setIsColdStarting] = useState(false);
  const [isFallbackMode, setIsFallbackMode] = useState(false);

  const [pinnedListings, setPinnedListings] = useState<PinnedListing[]>([]);
  const [isCompareOpen, setIsCompareOpen] = useState(false);
  const [backendComparison, setBackendComparison] = useState<CompareResponse | null>(
    null
  );
  const [isSyncingCompare, setIsSyncingCompare] = useState(false);

  const [isPassportOpen, setIsPassportOpen] = useState(false);
  const [passportIssuedAt, setPassportIssuedAt] = useState<string>("");

  const [mobileTab, setMobileTab] = useState<"inputs" | "report">("inputs");
  const [hasMounted, setHasMounted] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setHasMounted(true);
    setPassportIssuedAt(new Date().toISOString());

    // Restore shared Digital Battery Passport from ?passport=... URL query
    const params = new URLSearchParams(window.location.search);
    const token = params.get("passport");
    if (token) {
      const restored = decodePassportToken(token);
      if (restored) {
        setRequest(restored.request);
        setEvaluation(restored.evaluation);
        setPassportIssuedAt(restored.issuedAt);
        setIsPassportOpen(true);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchHealth(controller.signal)
      .then((res) => setHealth(res))
      .catch(() => setHealth(null));

    fetchBenchmarks(controller.signal)
      .then((res) => setBenchmarks(res))
      .catch(() => setBenchmarks(null));

    return () => controller.abort();
  }, []);

  // 150ms debounced evaluation keeping prior data visible cleanly
  useEffect(() => {
    const debounceTimer = window.setTimeout(() => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setIsFetching(true);

      const coldTimer = window.setTimeout(() => {
        if (!controller.signal.aborted) {
          setIsColdStarting(true);
        }
      }, COLD_START_BANNER_DELAY_MS);

      evaluateBattery(request, controller.signal)
        .then((res) => {
          setEvaluation(res);
          setIsFallbackMode(false);
        })
        .catch((err: unknown) => {
          if (err instanceof DOMException && err.name === "AbortError") return;
          setEvaluation(estimateBatteryLocally(request));
          setIsFallbackMode(true);
        })
        .finally(() => {
          window.clearTimeout(coldTimer);
          if (!controller.signal.aborted) {
            setIsFetching(false);
            setIsColdStarting(false);
          }
        });
    }, DEBOUNCE_MS);

    return () => window.clearTimeout(debounceTimer);
  }, [request]);

  // Keep comparison drawer synced with /api/v1/compare
  useEffect(() => {
    if (pinnedListings.length === 0) {
      setBackendComparison(null);
      return;
    }

    const controller = new AbortController();
    setIsSyncingCompare(true);
    compareListings(
      {
        listings: pinnedListings.map((entry) => ({
          ...entry.request,
          listing_label: entry.label,
        })),
      },
      controller.signal
    )
      .then((res) => setBackendComparison(res))
      .catch(() => {
        // Drawer works smoothly with pinned evaluations if API is offline
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsSyncingCompare(false);
        }
      });

    return () => controller.abort();
  }, [pinnedListings]);

  const handleSelectVehicle = (vehicle: GarageVehicle) => {
    selectVehicle(vehicle.id);
    setRequest((prev) => ({
      ...prev,
      vehicle_specs: toVehicleSpecs(vehicle),
    }));
  };

  const handleSaveCustomVehicle = (specs: VehicleSpecs) => {
    const created = addVehicle(specs);
    setRequest((prev) => ({
      ...prev,
      vehicle_specs: toVehicleSpecs(created),
    }));
  };

  const handleDeleteCustomVehicle = (id: string) => {
    deleteVehicle(id);
    if (selectedId === id) {
      const remaining = vehicles.filter((v) => v.id !== id);
      const next = remaining[0];
      if (next) {
        setRequest((prev) => ({
          ...prev,
          vehicle_specs: toVehicleSpecs(next),
        }));
      }
    }
  };

  const handleRequestChange = (next: EvaluationRequest) => {
    setActiveScenarioId(null);
    setRequest(next);
  };

  const handleScenarioClick = (scenario: UsageScenarioPreset) => {
    setActiveScenarioId(scenario.id);
    setRequest((prev) => ({
      ...prev,
      ...scenario.patch,
    }));
  };

  const handleCsvEvaluated = (result: CsvTelemetryParseResponse) => {
    setActiveScenarioId(null);
    setRequest(result.evaluation_request);
    setEvaluation(result.evaluation);
    setIsFallbackMode(false);
  };

  const handlePinListing = () => {
    if (!evaluation || pinnedListings.length >= 3) return;
    const shortName = selectedVehicle?.model ?? request.vehicle_specs.name;
    const newEntry: PinnedListing = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      label: `#${pinnedListings.length + 1} ${shortName} (${request.vehicle_age_years}y)`,
      vehicleDisplayName: request.vehicle_specs.name,
      chemistry: request.vehicle_specs.chemistry,
      nominalPackKwh: request.vehicle_specs.nominal_kwh,
      request: { ...request },
      evaluation,
    };
    setPinnedListings((prev) => [...prev, newEntry]);
    setIsCompareOpen(true);
  };

  const effectiveEfficiencyWhPerKm =
    request.vehicle_specs.efficiency_wh_per_km ??
    (request.vehicle_specs.nominal_kwh * 1000) / request.vehicle_specs.rated_range_km;

  if (!hasMounted) {
    return (
      <div className="min-h-screen bg-canvas text-ink-primary">
        <header className="sticky top-0 z-30 h-16 border-b border-border-subtle bg-surface/95">
          <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between px-4 sm:px-6">
            <div className="flex items-center gap-2.5">
              <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
              <span className="font-mono text-sm font-semibold tracking-tight text-ink-primary sm:text-base">
                VoltCheck <span className="text-ink-muted">{"//"}</span> EV Battery Telemetry
              </span>
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
          <div className="flex flex-col gap-6 lg:flex-row">
            <div className="h-[520px] w-full shrink-0 animate-pulse rounded-xl border border-border-subtle bg-surface lg:w-[390px]" />
            <div className="flex-1 space-y-6">
              <div className="h-52 animate-pulse rounded-xl border border-border-subtle bg-surface" />
              <div className="h-44 animate-pulse rounded-xl border border-border-subtle bg-surface" />
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas pb-20 text-ink-primary lg:pb-10">
      {/* Sticky Top Utility Header (h-16) */}
      <header className="no-print sticky top-0 z-30 h-16 border-b border-border-subtle bg-surface/95 backdrop-blur-xs">
        <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-6">
          {/* Left: Product Title & Live Status Dot */}
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              title={
                isFallbackMode
                  ? "Edge Fallback Estimator (<2ms)"
                  : health?.artifact_loaded
                    ? `Live API (Model v${health.model_version})`
                    : "Connecting to API"
              }
              className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                isFallbackMode
                  ? "bg-verdict-negotiate"
                  : health?.artifact_loaded
                    ? "bg-emerald-500"
                    : "bg-slate-300"
              }`}
            />
            <span className="truncate font-mono text-sm font-semibold tracking-tight text-ink-primary sm:text-base">
              VoltCheck <span className="text-ink-muted">{"//"}</span> EV Battery Telemetry
            </span>
          </div>

          {/* Center: 3 One-Click Usage Scenario Presets (desktop) */}
          <div className="hidden items-center gap-1.5 rounded-lg border border-border-subtle bg-canvas p-1 xl:flex">
            {USAGE_SCENARIOS.map((scenario) => {
              const active = activeScenarioId === scenario.id;
              return (
                <button
                  key={scenario.id}
                  type="button"
                  onClick={() => handleScenarioClick(scenario)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    active
                      ? "bg-surface text-brand-primary shadow-xs ring-1 ring-border-subtle"
                      : "text-ink-secondary hover:text-ink-primary"
                  }`}
                >
                  {scenario.label}
                </button>
              );
            })}
          </div>

          {/* Right: Battery Passport, Pin & Compare Drawer Controls */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={!evaluation}
              onClick={() => {
                setPassportIssuedAt(new Date().toISOString());
                setIsPassportOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs font-medium text-ink-primary transition-colors hover:border-brand-primary hover:text-brand-primary disabled:opacity-50"
            >
              <FileBadge2 className="h-3.5 w-3.5 text-brand-primary" />
              <span className="hidden md:inline">Generate Battery Passport</span>
            </button>

            <button
              type="button"
              disabled={!evaluation || pinnedListings.length >= 3}
              onClick={handlePinListing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-brand-primary bg-brand-primary px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Pin className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">
                {pinnedListings.length >= 3 ? "Pinned (3/3)" : "Pin Listing"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setIsCompareOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs font-medium text-ink-primary tabular-nums transition-colors hover:bg-canvas"
            >
              <GitCompareArrows className="h-3.5 w-3.5 text-brand-primary" />
              <span className="hidden sm:inline">Compare Pinned</span> ({pinnedListings.length})
            </button>
          </div>
        </div>
      </header>

      {/* Sub-header Scenario Bar on tablet/mobile (< xl) */}
      <div className="no-print border-b border-border-subtle bg-surface px-4 py-2 xl:hidden">
        <div className="mx-auto flex max-w-[1440px] items-center gap-2 overflow-x-auto">
          <span className="shrink-0 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Scenarios:
          </span>
          {USAGE_SCENARIOS.map((scenario) => {
            const active = activeScenarioId === scenario.id;
            return (
              <button
                key={scenario.id}
                type="button"
                onClick={() => handleScenarioClick(scenario)}
                className={`shrink-0 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                  active
                    ? "border-brand-primary bg-brand-primary-soft text-brand-primary"
                    : "border-border-subtle bg-canvas text-ink-secondary hover:text-ink-primary"
                }`}
              >
                {scenario.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Split-Pane Workspace */}
      <main className="no-print mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
        {isColdStarting && (
          <div className="mb-4 flex items-center gap-2.5 rounded-xl border border-teal-200 bg-brand-primary-soft px-4 py-2.5 text-xs text-ink-primary">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-brand-primary" />
            <span>
              <strong>Waking up ML inference engine...</strong> Render free-tier cold starts can
              take a few seconds on the first request.
            </span>
          </div>
        )}

        {isFallbackMode && !isColdStarting && (
          <div className="mb-4 flex items-center gap-2.5 rounded-xl border border-amber-200 bg-verdict-negotiate-bg px-4 py-2.5 text-xs text-amber-900">
            <CloudOff className="h-4 w-4 shrink-0 text-verdict-negotiate" />
            <span>
              <strong>Edge Fallback Mode (&lt;2ms):</strong> Backend unreachable — running
              exported LightGBM tree inference locally in browser.
            </span>
          </div>
        )}

        <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
          {/* Left Rail */}
          <aside
            className={`w-full shrink-0 space-y-4 lg:sticky lg:top-20 lg:block lg:h-[calc(100vh-6rem)] lg:w-[390px] lg:overflow-y-auto lg:pr-1 ${
              mobileTab === "inputs" ? "block" : "hidden"
            }`}
          >
            <VehicleSelector
              vehicles={vehicles}
              selectedId={selectedId}
              onSelectVehicle={handleSelectVehicle}
              onDeleteCustomVehicle={handleDeleteCustomVehicle}
              onOpenAddModal={() => setIsAddModalOpen(true)}
            />
            <InspectionControlRail
              values={request}
              onChange={handleRequestChange}
              isFetching={isFetching}
            />
          </aside>

          {/* Right Diagnostic Canvas */}
          <div
            className={`min-w-0 flex-1 space-y-6 lg:block ${
              mobileTab === "report" ? "block" : "hidden"
            }`}
          >
            {/* Top-of-Canvas Mode Switcher */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label="Diagnostic mode switcher"
                className="inline-flex flex-wrap rounded-lg border border-border-subtle bg-surface p-1 shadow-2xs"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={canvasMode === "simulator"}
                  onClick={() => setCanvasMode("simulator")}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    canvasMode === "simulator"
                      ? "bg-ink-primary text-white"
                      : "text-ink-secondary hover:text-ink-primary"
                  }`}
                >
                  <Sliders className="h-3.5 w-3.5" />
                  Inspection Simulator
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={canvasMode === "route"}
                  onClick={() => setCanvasMode("route")}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    canvasMode === "route"
                      ? "bg-brand-primary text-white"
                      : "text-ink-secondary hover:text-ink-primary"
                  }`}
                >
                  <Navigation className="h-3.5 w-3.5" />
                  Trip Feasibility
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={canvasMode === "telemetry"}
                  onClick={() => setCanvasMode("telemetry")}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    canvasMode === "telemetry"
                      ? "bg-brand-primary text-white"
                      : "text-ink-secondary hover:text-ink-primary"
                  }`}
                >
                  <Activity className="h-3.5 w-3.5" />
                  Live OBD-II / BMS Stream
                </button>
              </div>

              <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                Active pack:{" "}
                <strong className="text-ink-primary">{request.vehicle_specs.name}</strong>
              </span>
            </div>

            {canvasMode === "simulator" && (
              <>
                <VerdictHeroCard
                  evaluation={evaluation}
                  nominalPackKwh={request.vehicle_specs.nominal_kwh}
                  vehicleDisplayName={request.vehicle_specs.name}
                  isFetching={isFetching}
                />

                <RealWorldRangeGrid
                  rangeKm={evaluation?.real_world_range_km ?? null}
                  ratedRangeKm={request.vehicle_specs.rated_range_km}
                  rangeStandard={selectedVehicle?.range_standard ?? "WLTP"}
                  isFetching={isFetching}
                />

                <DegradationTrajectoryChart
                  currentSoh={evaluation?.predicted_soh_pct ?? null}
                  forecast={evaluation?.degradation_forecast_5yr ?? []}
                  nominalPackKwh={request.vehicle_specs.nominal_kwh}
                  usableCapacityRatio={1.0}
                  ratedRangeKm={request.vehicle_specs.rated_range_km}
                  isFetching={isFetching}
                />

                <ShapExplainabilityCard
                  drivers={evaluation?.shap_drivers ?? []}
                  isFetching={isFetching}
                />

                <RoutePlannerCard
                  usableKwh={evaluation?.estimated_usable_kwh ?? null}
                  efficiencyWhPerKm={effectiveEfficiencyWhPerKm}
                  ambientTempC={request.avg_ambient_temp_c}
                  vehicleName={request.vehicle_specs.name}
                />
              </>
            )}

            {canvasMode === "route" && (
              <RoutePlannerCard
                usableKwh={evaluation?.estimated_usable_kwh ?? null}
                efficiencyWhPerKm={effectiveEfficiencyWhPerKm}
                ambientTempC={request.avg_ambient_temp_c}
                vehicleName={request.vehicle_specs.name}
              />
            )}

            {canvasMode === "telemetry" && (
              <LiveTelemetryView
                specs={request.vehicle_specs}
                baseSohPct={evaluation?.predicted_soh_pct ?? 88.5}
                vehicleAgeYears={request.vehicle_age_years}
                climateZone={request.climate_zone}
                askingPrice={request.asking_price}
                onCsvEvaluated={handleCsvEvaluated}
                onSwitchToSimulator={() => setCanvasMode("simulator")}
              />
            )}
          </div>
        </div>
      </main>

      {/* Mobile Fixed Bottom Segmented Pill Toggle (< 1024px) */}
      <div className="no-print fixed inset-x-0 bottom-4 z-40 flex justify-center px-4 lg:hidden">
        <div
          role="tablist"
          aria-label="Mobile workspace view switcher"
          className="inline-flex rounded-full border border-border-subtle bg-surface/95 p-1 shadow-lg backdrop-blur-xs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === "inputs"}
            onClick={() => setMobileTab("inputs")}
            className={`rounded-full px-4 py-2 text-xs font-semibold transition-colors ${
              mobileTab === "inputs"
                ? "bg-ink-primary text-white"
                : "text-ink-secondary hover:text-ink-primary"
            }`}
          >
            1. Vehicle Inputs
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === "report"}
            onClick={() => setMobileTab("report")}
            className={`rounded-full px-4 py-2 text-xs font-semibold transition-colors ${
              mobileTab === "report"
                ? "bg-brand-primary text-white"
                : "text-ink-secondary hover:text-ink-primary"
            }`}
          >
            2. Health Report
          </button>
        </div>
      </div>

      <AddVehicleModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        onSave={handleSaveCustomVehicle}
      />

      <CompareModalDrawer
        isOpen={isCompareOpen}
        pinnedListings={pinnedListings}
        backendComparison={backendComparison}
        isSyncingCompare={isSyncingCompare}
        onClose={() => setIsCompareOpen(false)}
        onRemove={(id) =>
          setPinnedListings((prev) => prev.filter((item) => item.id !== id))
        }
        onClearAll={() => setPinnedListings([])}
      />

      <BatteryPassportModal
        isOpen={isPassportOpen}
        request={request}
        evaluation={evaluation}
        benchmarks={benchmarks}
        issuedAt={passportIssuedAt}
        onClose={() => setIsPassportOpen(false)}
      />
    </div>
  );
}
