"use client";

import { useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowRight,
  FileSpreadsheet,
  Loader2,
  Pause,
  Play,
  Sparkles,
  Thermometer,
  UploadCloud,
  Zap,
} from "lucide-react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { API_BASE_URL, parseTelemetryCsv } from "@/lib/api";
import type {
  ClimateZone,
  CsvTelemetryParseResponse,
  TelemetryFrame,
  VehicleSpecs,
} from "@/types/battery";

interface LiveTelemetryViewProps {
  specs: VehicleSpecs;
  baseSohPct: number;
  vehicleAgeYears: number;
  climateZone: ClimateZone;
  askingPrice: number | null | undefined;
  onCsvEvaluated: (result: CsvTelemetryParseResponse) => void;
  onSwitchToSimulator: () => void;
}

interface TelemetryPoint {
  timeLabel: string;
  pack_voltage_v: number;
  max_cell_temp_c: number;
  pack_current_a: number;
}

interface ChartTooltipProps {
  active?: boolean;
  payload?: Array<{
    name?: string;
    value?: number;
    color?: string;
  }>;
  label?: string;
}

function TelemetryTooltip({ active, payload, label }: ChartTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-lg border border-border-subtle bg-surface p-3 text-xs shadow-sm tabular-nums">
      <p className="mb-1.5 font-mono font-semibold text-ink-primary">{label}</p>
      <div className="space-y-1 font-mono">
        {payload.map((entry) => (
          <div key={entry.name} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-ink-secondary">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: entry.color }}
              />
              {entry.name}
            </span>
            <span className="font-semibold text-ink-primary">
              {typeof entry.value === "number" ? entry.value.toFixed(1) : "—"}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

const SAMPLE_CAR_SCANNER_CSV = [
  "Timestamp,SOC (%),HV Battery Voltage (V),HV Battery Current (A),HV Battery Temp (°C),Odometer (km)",
  "2026-12-12T08:15:00Z,84.0,369.2,14.5,29.5,46210",
  "2026-12-12T08:15:05Z,83.8,364.8,78.0,30.1,46210",
  "2026-12-12T08:15:10Z,83.5,361.4,112.0,30.8,46211",
  "2026-12-12T08:15:15Z,83.4,371.5,-42.0,31.0,46211",
  "2026-12-12T08:15:20Z,83.2,366.1,45.0,31.3,46212",
  "2026-12-12T08:15:25Z,83.0,362.7,96.0,31.7,46212",
  "2026-12-12T08:15:30Z,82.9,372.0,-38.5,31.9,46213",
  "2026-12-12T08:15:35Z,82.8,376.4,-68.0,32.4,46213",
].join("\n");

export function LiveTelemetryView({
  specs,
  baseSohPct,
  vehicleAgeYears,
  climateZone,
  askingPrice,
  onCsvEvaluated,
  onSwitchToSimulator,
}: LiveTelemetryViewProps) {
  const [isStreaming, setIsStreaming] = useState(true);
  const [streamStatus, setStreamStatus] = useState<
    "connecting" | "connected" | "paused" | "error"
  >("connecting");
  const [frames, setFrames] = useState<TelemetryFrame[]>([]);

  const [isDragging, setIsDragging] = useState(false);
  const [isParsingCsv, setIsParsingCsv] = useState(false);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [csvResult, setCsvResult] = useState<CsvTelemetryParseResponse | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isStreaming) {
      setStreamStatus("paused");
      return;
    }

    setStreamStatus("connecting");
    const params = new URLSearchParams({
      nominal_kwh: String(specs.nominal_kwh),
      chemistry: specs.chemistry,
      base_soh: String(baseSohPct),
    });
    const url = `${API_BASE_URL}/api/v1/telemetry/stream?${params.toString()}`;
    const eventSource = new EventSource(url);

    eventSource.onopen = () => {
      setStreamStatus("connected");
    };

    eventSource.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as TelemetryFrame;
        setStreamStatus("connected");
        setFrames((prev) => [...prev.slice(-59), parsed]);
      } catch {
        // Ignore malformed SSE packets
      }
    };

    eventSource.onerror = () => {
      setStreamStatus("error");
    };

    return () => {
      eventSource.close();
    };
  }, [isStreaming, specs.nominal_kwh, specs.chemistry, baseSohPct]);

  const latest = frames[frames.length - 1] ?? null;

  const chartData: TelemetryPoint[] = frames.map((frame, index) => {
    const dt = new Date(frame.timestamp);
    const label = Number.isNaN(dt.getTime())
      ? `${index}s`
      : dt.toLocaleTimeString("en-US", {
          hour12: false,
          minute: "2-digit",
          second: "2-digit",
        });
    return {
      timeLabel: label,
      pack_voltage_v: frame.pack_voltage_v,
      max_cell_temp_c: frame.max_cell_temp_c,
      pack_current_a: frame.pack_current_a,
    };
  });

  const handleCsvFile = async (file: File) => {
    setIsParsingCsv(true);
    setCsvError(null);
    try {
      const result = await parseTelemetryCsv(file, {
        specs,
        vehicle_age_years: vehicleAgeYears,
        climate_zone: climateZone,
        asking_price: askingPrice,
      });
      setCsvResult(result);
      onCsvEvaluated(result);
    } catch (err: unknown) {
      setCsvError(
        err instanceof Error ? err.message : "Failed to parse OBD-II CSV log."
      );
    } finally {
      setIsParsingCsv(false);
    }
  };

  const handleLoadSampleCsv = () => {
    const sampleFile = new File([SAMPLE_CAR_SCANNER_CSV], "sample_elm327_trip.csv", {
      type: "text/csv",
    });
    void handleCsvFile(sampleFile);
  };

  const deltaMv = latest?.cell_voltage_delta_mv ?? null;
  const deltaTone =
    deltaMv === null
      ? "text-ink-primary border-border-subtle bg-canvas"
      : deltaMv > 35
        ? "text-verdict-walk border-red-200 bg-verdict-walk-bg"
        : deltaMv >= 25
          ? "text-verdict-negotiate border-amber-200 bg-verdict-negotiate-bg"
          : "text-verdict-buy border-teal-200 bg-brand-primary-soft";

  return (
    <div className="space-y-6">
      {/* Live SSE Stream Header & Controls */}
      <section className="ev-card rounded-xl p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-sm font-semibold text-ink-primary">
                Live OBD-II / CAN-Bus Telemetry Stream
              </h2>

              {streamStatus === "connected" ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-mono text-[10px] font-semibold tracking-wide text-emerald-700">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                  LIVE 1Hz CAN-BUS
                </span>
              ) : streamStatus === "paused" ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-surface-muted px-2.5 py-0.5 font-mono text-[10px] font-semibold text-ink-muted">
                  PAUSED
                </span>
              ) : streamStatus === "error" ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-verdict-negotiate-bg px-2.5 py-0.5 font-mono text-[10px] font-semibold text-verdict-negotiate">
                  RECONNECTING STREAM...
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-200 bg-brand-primary-soft px-2.5 py-0.5 font-mono text-[10px] font-semibold text-brand-primary">
                  CONNECTING 1Hz STREAM
                </span>
              )}
            </div>
            <p className="text-xs text-ink-muted">
              Real-time UDS BMS frames for {specs.name} ({specs.chemistry} ·{" "}
              {specs.nominal_kwh.toFixed(1)} kWh)
            </p>
          </div>

          <button
            type="button"
            onClick={() => setIsStreaming((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
              isStreaming
                ? "border-border-subtle bg-canvas text-ink-primary hover:bg-surface-muted"
                : "border-brand-primary bg-brand-primary text-white hover:bg-teal-700"
            }`}
          >
            {isStreaming ? (
              <>
                <Pause className="h-3.5 w-3.5" />
                Pause Stream
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" />
                Start Stream
              </>
            )}
          </button>
        </div>

        {/* 4 Crisp Live Telemetry KPI Tiles */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-lg border border-border-subtle bg-canvas p-3.5 tabular-nums">
            <div className="flex items-center justify-between text-[11px] font-medium text-ink-muted">
              <span>Pack Voltage</span>
              <Zap className="h-3.5 w-3.5 text-brand-primary" />
            </div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-ink-primary">
              {latest ? `${latest.pack_voltage_v.toFixed(1)} V` : "—"}
            </div>
            <div className="mt-1 font-mono text-[11px] text-ink-muted">
              {latest ? `${latest.soc_pct.toFixed(1)}% SoC` : "Awaiting frame"}
            </div>
          </div>

          <div className="rounded-lg border border-border-subtle bg-canvas p-3.5 tabular-nums">
            <div className="flex items-center justify-between text-[11px] font-medium text-ink-muted">
              <span>Instant Current &amp; C-Rate</span>
              <Activity className="h-3.5 w-3.5 text-sky-600" />
            </div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-ink-primary">
              {latest
                ? `${latest.pack_current_a >= 0 ? "+" : ""}${latest.pack_current_a.toFixed(1)} A`
                : "—"}
            </div>
            <div className="mt-1 flex items-center justify-between font-mono text-[11px]">
              <span className="text-ink-muted">
                {latest ? `${latest.c_rate.toFixed(2)}C` : "—"}
              </span>
              {latest && (
                <span
                  className={
                    latest.pack_current_a < 0
                      ? "font-semibold text-verdict-buy"
                      : "text-ink-secondary"
                  }
                >
                  {latest.pack_current_a < 0 ? "REGEN" : "DISCHARGE"}
                </span>
              )}
            </div>
          </div>

          <div className={`rounded-lg border p-3.5 tabular-nums transition-colors ${deltaTone}`}>
            <div className="flex items-center justify-between text-[11px] font-medium opacity-85">
              <span>Cell Imbalance Delta</span>
              <span className="font-mono text-[10px] font-semibold">
                {deltaMv !== null && deltaMv > 35 ? "HIGH" : deltaMv !== null && deltaMv >= 25 ? "ELEVATED" : "OK"}
              </span>
            </div>
            <div className="mt-1.5 font-mono text-2xl font-bold">
              {latest ? `${latest.cell_voltage_delta_mv.toFixed(1)} mV` : "—"}
            </div>
            <div className="mt-1 font-mono text-[11px] opacity-80">
              Threshold: &gt; 35 mV alert
            </div>
          </div>

          <div className="rounded-lg border border-border-subtle bg-canvas p-3.5 tabular-nums">
            <div className="flex items-center justify-between text-[11px] font-medium text-ink-muted">
              <span>Max Cell Temp</span>
              <Thermometer className="h-3.5 w-3.5 text-amber-600" />
            </div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-ink-primary">
              {latest ? `${latest.max_cell_temp_c.toFixed(1)}°C` : "—"}
            </div>
            <div className="mt-1 font-mono text-[11px] text-ink-muted">
              {latest
                ? `Min ${latest.min_cell_temp_c.toFixed(1)}°C · ${latest.internal_resistance_mohm.toFixed(1)} mΩ`
                : "Awaiting frame"}
            </div>
          </div>
        </div>

        {/* Rolling 60-Second Recharts Live Line Chart */}
        <div className="mt-5 rounded-lg border border-border-subtle bg-canvas p-4">
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-semibold text-ink-primary">
              Rolling 60-Second Pack Voltage &amp; Cell Thermal Trace
            </span>
            <span className="font-mono text-[11px] text-ink-muted tabular-nums">
              {frames.length} / 60 frames buffered
            </span>
          </div>

          <div className="w-full" style={{ height: 240 }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={chartData}
                margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="timeLabel"
                  tick={{ fill: "#64748B", fontSize: 10 }}
                  axisLine={{ stroke: "#E2E8F0" }}
                  tickLine={false}
                  minTickGap={24}
                />
                <YAxis
                  yAxisId="voltage"
                  domain={["auto", "auto"]}
                  tickFormatter={(v: number) => `${Math.round(v)}V`}
                  tick={{ fill: "#0284C7", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  yAxisId="temp"
                  orientation="right"
                  domain={["auto", "auto"]}
                  tickFormatter={(v: number) => `${v.toFixed(0)}°C`}
                  tick={{ fill: "#D97706", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<TelemetryTooltip />} />
                <Legend wrapperStyle={{ fontSize: "11px" }} />
                <Line
                  yAxisId="voltage"
                  type="monotone"
                  dataKey="pack_voltage_v"
                  name="Pack Voltage (V)"
                  stroke="#0284C7"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  yAxisId="temp"
                  type="monotone"
                  dataKey="max_cell_temp_c"
                  name="Max Cell Temp (°C)"
                  stroke="#D97706"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* ELM327 / Car Scanner CSV Dropzone */}
      <section className="ev-card rounded-xl p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-ink-primary">
              OBD-II / Car Scanner CSV Log Ingestion
            </h2>
            <p className="text-xs text-ink-muted">
              Extract dV/dI internal resistance, peak C-rate, and auto-populate the health verdict
            </p>
          </div>

          <button
            type="button"
            disabled={isParsingCsv}
            onClick={handleLoadSampleCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-brand-primary bg-brand-primary-soft px-3 py-1.5 text-xs font-semibold text-brand-primary transition-colors hover:bg-brand-primary hover:text-white disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Load Sample Real Trip Log
          </button>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            const dropped = e.dataTransfer.files?.[0];
            if (dropped) {
              void handleCsvFile(dropped);
            }
          }}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
            isDragging
              ? "border-brand-primary bg-brand-primary-soft/60"
              : "border-border-strong bg-canvas hover:border-brand-primary/60 hover:bg-surface"
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const selected = e.target.files?.[0];
              if (selected) {
                void handleCsvFile(selected);
              }
              e.target.value = "";
            }}
          />

          {isParsingCsv ? (
            <Loader2 className="h-7 w-7 animate-spin text-brand-primary" />
          ) : (
            <UploadCloud className="h-7 w-7 text-brand-primary" />
          )}

          <p className="mt-2 text-xs font-semibold text-ink-primary">
            Upload ELM327 / Car Scanner CSV
          </p>
          <p className="mt-1 text-[11px] text-ink-muted">
            Drag &amp; drop a `.csv` file with `HV Battery Voltage (V)`, `HV Battery Current (A)`,
            `HV Battery Temp (°C)`, `SOC (%)`, and `Odometer (km)`
          </p>
        </div>

        {csvError && (
          <div className="mt-3 rounded-lg border border-red-200 bg-verdict-walk-bg px-3 py-2 text-xs font-medium text-verdict-walk">
            {csvError}
          </div>
        )}

        {csvResult && (
          <div className="mt-4 space-y-3 rounded-xl border border-teal-200 bg-brand-primary-soft/50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-ink-primary">
                <FileSpreadsheet className="h-4 w-4 text-brand-primary" />
                <span>
                  Parsed {csvResult.session_metrics.rows_parsed} OBD-II frames · Verdict:{" "}
                  <strong className="font-mono">
                    {csvResult.evaluation.buyer_verdict.rating.toUpperCase()}
                  </strong>{" "}
                  ({csvResult.evaluation.predicted_soh_pct.toFixed(1)}% SoH)
                </span>
              </div>

              <button
                type="button"
                onClick={onSwitchToSimulator}
                className="inline-flex items-center gap-1 rounded-md bg-brand-primary px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-700"
              >
                Inspect Full Report
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 font-mono text-[11px] tabular-nums sm:grid-cols-5">
              <div className="rounded-md border border-border-subtle bg-surface px-2.5 py-1.5">
                <div className="text-[10px] text-ink-muted">Peak C-Rate</div>
                <div className="font-semibold text-ink-primary">
                  {csvResult.session_metrics.peak_c_rate.toFixed(2)}C
                </div>
              </div>
              <div className="rounded-md border border-border-subtle bg-surface px-2.5 py-1.5">
                <div className="text-[10px] text-ink-muted">Avg Pack Temp</div>
                <div className="font-semibold text-ink-primary">
                  {csvResult.session_metrics.avg_pack_temp_c.toFixed(1)}°C
                </div>
              </div>
              <div className="rounded-md border border-border-subtle bg-surface px-2.5 py-1.5">
                <div className="text-[10px] text-ink-muted">dV/dI Resistance</div>
                <div className="font-semibold text-ink-primary">
                  {csvResult.session_metrics.internal_resistance_mohm.toFixed(1)} mΩ
                </div>
              </div>
              <div className="rounded-md border border-border-subtle bg-surface px-2.5 py-1.5">
                <div className="text-[10px] text-ink-muted">Inferred DC %</div>
                <div className="font-semibold text-ink-primary">
                  {csvResult.session_metrics.inferred_dc_fast_charge_pct.toFixed(0)}%
                </div>
              </div>
              <div className="rounded-md border border-border-subtle bg-surface px-2.5 py-1.5">
                <div className="text-[10px] text-ink-muted">Odometer</div>
                <div className="font-semibold text-ink-primary">
                  {csvResult.session_metrics.observed_odometer_km.toLocaleString()} km
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
