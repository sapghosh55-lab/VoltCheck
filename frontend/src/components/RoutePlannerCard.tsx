"use client";

import { useState } from "react";
import {
  CheckCircle2,
  Loader2,
  Mountain,
  Navigation,
  Users,
  XCircle,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { checkRouteFeasibility } from "@/lib/api";
import type { ElevationPoint, RouteCheckResponse } from "@/types/battery";

interface RoutePlannerCardProps {
  usableKwh: number | null;
  efficiencyWhPerKm: number;
  ambientTempC: number;
  vehicleName: string;
}

interface ElevationTooltipProps {
  active?: boolean;
  payload?: Array<{
    payload?: ElevationPoint;
  }>;
}

function ElevationTooltip({ active, payload }: ElevationTooltipProps) {
  const pt = payload?.[0]?.payload;
  if (!active || !pt) return null;
  return (
    <div className="rounded-lg border border-border-subtle bg-surface px-3 py-2 text-xs shadow-sm tabular-nums">
      <div className="font-mono font-semibold text-ink-primary">
        {pt.km.toFixed(1)} km · {Math.round(pt.elevation_m)} m
      </div>
    </div>
  );
}

const SAMPLE_CORRIDORS = [
  { label: "Bengaluru → Mysuru", origin: "Bengaluru", destination: "Mysuru" },
  { label: "Mumbai → Pune", origin: "Mumbai", destination: "Pune" },
  { label: "Delhi → Jaipur", origin: "Delhi", destination: "Jaipur" },
];

export function RoutePlannerCard({
  usableKwh,
  efficiencyWhPerKm,
  ambientTempC,
  vehicleName,
}: RoutePlannerCardProps) {
  const [origin, setOrigin] = useState("Bengaluru");
  const [destination, setDestination] = useState("Mysuru");
  const [passengerCount, setPassengerCount] = useState(2);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RouteCheckResponse | null>(null);

  const runCheck = async (orig = origin, dest = destination) => {
    if (!usableKwh || !orig.trim() || !dest.trim()) return;
    setIsLoading(true);
    setError(null);
    try {
      const resp = await checkRouteFeasibility({
        origin: orig.trim(),
        destination: dest.trim(),
        usable_kwh: usableKwh,
        efficiency_wh_per_km: efficiencyWhPerKm,
        ambient_temp_c: ambientTempC,
        passenger_count: passengerCount,
        starting_soc_pct: 100,
      });
      setResult(resp);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Route check failed.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <section className="ev-card rounded-xl p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-ink-primary">
            Trip Feasibility Test
          </h2>
          <p className="text-xs text-ink-muted">
            OSRM driving distance &amp; 20-point elevation climb/regen energy model using{" "}
            <strong className="font-mono text-ink-primary">
              {usableKwh ? `${usableKwh.toFixed(1)} kWh` : "evaluated"}
            </strong>{" "}
            degraded pack ({vehicleName})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {SAMPLE_CORRIDORS.map((corridor) => (
            <button
              key={corridor.label}
              type="button"
              onClick={() => {
                setOrigin(corridor.origin);
                setDestination(corridor.destination);
                void runCheck(corridor.origin, corridor.destination);
              }}
              className="rounded-md border border-border-subtle bg-canvas px-2 py-1 text-[11px] font-medium text-ink-secondary transition-colors hover:border-brand-primary hover:text-brand-primary"
            >
              {corridor.label}
            </button>
          ))}
        </div>
      </div>

      {/* Controls Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void runCheck();
        }}
        className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end"
      >
        <label className="block space-y-1 sm:col-span-4">
          <span className="text-[11px] font-medium text-ink-secondary">Origin</span>
          <input
            type="text"
            value={origin}
            onChange={(e) => setOrigin(e.target.value)}
            placeholder="e.g., Bengaluru"
            className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs font-medium text-ink-primary outline-none focus:border-brand-primary"
          />
        </label>

        <label className="block space-y-1 sm:col-span-4">
          <span className="text-[11px] font-medium text-ink-secondary">Destination</span>
          <input
            type="text"
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
            placeholder="e.g., Mysuru"
            className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs font-medium text-ink-primary outline-none focus:border-brand-primary"
          />
        </label>

        <label className="block space-y-1 sm:col-span-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-secondary">
            <Users className="h-3 w-3" />
            Passengers
          </span>
          <select
            value={passengerCount}
            onChange={(e) => setPassengerCount(Number(e.target.value))}
            className="w-full rounded-lg border border-border-subtle bg-canvas px-2.5 py-2 font-mono text-xs font-medium text-ink-primary outline-none focus:border-brand-primary"
          >
            {[1, 2, 3, 4, 5].map((count) => (
              <option key={count} value={count}>
                {count} {count === 1 ? "person" : "people"}
              </option>
            ))}
          </select>
        </label>

        <div className="sm:col-span-2">
          <button
            type="submit"
            disabled={isLoading || !usableKwh}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-brand-primary px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Navigation className="h-3.5 w-3.5" />
            )}
            Test Route
          </button>
        </div>
      </form>

      {error && (
        <div className="mt-3 rounded-lg border border-red-200 bg-verdict-walk-bg px-3 py-2 text-xs font-medium text-verdict-walk">
          {error}
        </div>
      )}

      {result && (
        <div className="mt-5 space-y-4 border-t border-border-subtle pt-4">
          {/* Status Pill + Route KPI Row */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-ink-secondary">
              <strong className="text-ink-primary">{result.origin_label}</strong> →{" "}
              <strong className="text-ink-primary">{result.destination_label}</strong>
              {result.source === "fallback" && (
                <span className="ml-2 font-mono text-[10px] text-verdict-negotiate">
                  (offline route fallback)
                </span>
              )}
            </div>

            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-xs font-bold tabular-nums ${
                result.feasible
                  ? "border-teal-200 bg-brand-primary-soft text-brand-primary"
                  : "border-red-200 bg-verdict-walk-bg text-verdict-walk"
              }`}
            >
              {result.feasible ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <XCircle className="h-3.5 w-3.5" />
              )}
              {result.feasible ? "FEASIBLE" : "CHARGE STOP NEEDED"} ·{" "}
              {result.arrival_soc_pct.toFixed(1)}% Arrival SoC
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 font-mono text-xs tabular-nums sm:grid-cols-4">
            <div className="rounded-lg border border-border-subtle bg-canvas p-3">
              <div className="text-[10px] text-ink-muted">Distance</div>
              <div className="mt-0.5 text-base font-bold text-ink-primary">
                {result.distance_km.toFixed(1)} km
              </div>
            </div>
            <div className="rounded-lg border border-border-subtle bg-canvas p-3">
              <div className="flex items-center gap-1 text-[10px] text-ink-muted">
                <Mountain className="h-3 w-3" /> Climb Gain
              </div>
              <div className="mt-0.5 text-base font-bold text-ink-primary">
                +{Math.round(result.elevation_gain_m)} m
              </div>
            </div>
            <div className="rounded-lg border border-border-subtle bg-canvas p-3">
              <div className="text-[10px] text-ink-muted">Est. Trip Energy</div>
              <div className="mt-0.5 text-base font-bold text-ink-primary">
                {result.estimated_energy_kwh.toFixed(1)} kWh
              </div>
            </div>
            <div className="rounded-lg border border-border-subtle bg-canvas p-3">
              <div className="text-[10px] text-ink-muted">Arrival Reserve</div>
              <div
                className={`mt-0.5 text-base font-bold ${
                  result.feasible ? "text-brand-primary" : "text-verdict-walk"
                }`}
              >
                {result.arrival_soc_pct.toFixed(1)}%
              </div>
            </div>
          </div>

          {/* Elevation Profile Area Chart */}
          <div className="rounded-lg border border-border-subtle bg-canvas p-3.5">
            <div className="mb-2 text-[11px] font-semibold text-ink-secondary">
              Route Elevation Profile (m above sea level)
            </div>
            <div className="w-full" style={{ height: 180 }}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={result.elevation_profile}
                  margin={{ top: 6, right: 10, left: -16, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="elevFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0D9488" stopOpacity={0.22} />
                      <stop offset="95%" stopColor="#0D9488" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="km"
                    tickFormatter={(v: number) => `${Math.round(v)}km`}
                    tick={{ fill: "#64748B", fontSize: 10 }}
                    axisLine={{ stroke: "#E2E8F0" }}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={(v: number) => `${Math.round(v)}m`}
                    tick={{ fill: "#64748B", fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip content={<ElevationTooltip />} />
                  <Area
                    type="monotone"
                    dataKey="elevation_m"
                    stroke="#0D9488"
                    strokeWidth={2}
                    fill="url(#elevFill)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
