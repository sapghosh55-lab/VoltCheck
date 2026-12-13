"use client";

import { AlertTriangle, IndianRupee, Thermometer } from "lucide-react";
import { LiveWeatherSync } from "@/components/LiveWeatherSync";
import type { ClimateZone, EvaluationRequest } from "@/types/battery";

interface InspectionControlRailProps {
  values: EvaluationRequest;
  onChange: (next: EvaluationRequest) => void;
  isFetching: boolean;
}

const CLIMATE_OPTIONS: {
  value: ClimateZone;
  label: string;
  tempLabel: string;
  defaultTempC: number;
}[] = [
  { value: "temperate", label: "Temperate", tempLabel: "~21°C", defaultTempC: 21 },
  { value: "hot_humid", label: "Hot & Humid", tempLabel: "~31°C", defaultTempC: 31 },
  { value: "hot_arid", label: "Hot & Arid", tempLabel: "~38°C", defaultTempC: 38 },
  { value: "cold", label: "Cold", tempLabel: "~4°C", defaultTempC: 4 },
];

interface SliderFieldProps {
  id: string;
  label: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  step: number;
  warningText?: string;
  onChange: (value: number) => void;
}

function SliderField({
  id,
  label,
  unit,
  value,
  min,
  max,
  step,
  warningText,
  onChange,
}: SliderFieldProps) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs font-medium text-ink-primary">
          {label}
        </label>
        <div className="flex items-center gap-1.5">
          <input
            id={id}
            type="number"
            min={min}
            max={max}
            step={step}
            value={value}
            onChange={(e) => {
              const parsed = Number(e.target.value);
              if (!Number.isNaN(parsed)) {
                onChange(Math.max(min, Math.min(max, parsed)));
              }
            }}
            className="w-24 rounded-md border border-border-subtle bg-canvas px-2 py-1 text-right font-mono text-xs font-medium text-ink-primary tabular-nums outline-none transition-colors focus:border-brand-primary"
          />
          <span className="w-7 font-mono text-[11px] text-ink-muted tabular-nums">
            {unit}
          </span>
        </div>
      </div>

      <input
        aria-label={label}
        type="range"
        min={min}
        max={max}
        step={step}
        value={Math.min(max, Math.max(min, value))}
        onChange={(e) => onChange(Number(e.target.value))}
        className="ev-slider"
      />

      {warningText && (
        <div className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-verdict-negotiate-bg px-2 py-1 text-[11px] font-medium text-verdict-negotiate">
          <AlertTriangle className="h-3 w-3 shrink-0" />
          <span>{warningText}</span>
        </div>
      )}
    </div>
  );
}

export function InspectionControlRail({
  values,
  onChange,
  isFetching,
}: InspectionControlRailProps) {
  return (
    <section className="ev-card rounded-xl">
      <div className="flex items-center justify-between border-b border-border-subtle px-4 py-3">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Telemetry &amp; History
          </h2>
          <p className="text-xs text-ink-secondary">Live parameter calibration</p>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium tabular-nums transition-colors ${
            isFetching
              ? "border-amber-200 bg-verdict-negotiate-bg text-verdict-negotiate"
              : "border-teal-200 bg-brand-primary-soft text-brand-primary"
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              isFetching ? "animate-pulse bg-verdict-negotiate" : "bg-brand-primary"
            }`}
          />
          {isFetching ? "Syncing" : "Synced"}
        </span>
      </div>

      <div className="divide-y divide-border-subtle">
        {/* Section 1: Usage & Wear */}
        <div className="space-y-4 p-4">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Usage &amp; Wear
          </h3>

          <SliderField
            id="vehicle-age-input"
            label="Vehicle Age"
            unit="yrs"
            value={values.vehicle_age_years}
            min={0}
            max={15}
            step={0.5}
            onChange={(vehicle_age_years) =>
              onChange({ ...values, vehicle_age_years })
            }
          />

          <SliderField
            id="odometer-input"
            label="Odometer Reading"
            unit="km"
            value={values.odometer_km}
            min={0}
            max={300000}
            step={1000}
            onChange={(odometer_km) =>
              onChange({ ...values, odometer_km: Math.round(odometer_km) })
            }
          />
        </div>

        {/* Section 2: Charging Behavior */}
        <div className="space-y-4 p-4">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Charging Behavior
          </h3>

          <SliderField
            id="dc-fast-charge-input"
            label="DC Fast-Charge Ratio"
            unit="%"
            value={values.dc_fast_charge_pct}
            min={0}
            max={100}
            step={1}
            warningText={
              values.dc_fast_charge_pct > 50
                ? "High DC ratio (>50%) accelerates lithium plating"
                : undefined
            }
            onChange={(dc_fast_charge_pct) =>
              onChange({ ...values, dc_fast_charge_pct })
            }
          />

          <SliderField
            id="charge-limit-input"
            label="Daily Charge Limit"
            unit="%"
            value={values.avg_charge_limit_pct}
            min={50}
            max={100}
            step={1}
            warningText={
              values.avg_charge_limit_pct > 90
                ? "Frequent >90% SoC accelerates cathode oxidation"
                : undefined
            }
            onChange={(avg_charge_limit_pct) =>
              onChange({ ...values, avg_charge_limit_pct })
            }
          />
        </div>

        {/* Section 3: Environment & Pricing */}
        <div className="space-y-4 p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              Environment &amp; Pricing
            </h3>
            <label className="inline-flex items-center gap-1 text-[11px] text-ink-muted tabular-nums">
              <Thermometer className="h-3 w-3" />
              <input
                type="number"
                min={-25}
                max={55}
                step={0.5}
                aria-label="Average ambient temperature Celsius"
                value={values.avg_ambient_temp_c}
                onChange={(e) => {
                  const parsed = Number(e.target.value);
                  if (!Number.isNaN(parsed)) {
                    onChange({
                      ...values,
                      avg_ambient_temp_c: Math.max(-25, Math.min(55, parsed)),
                    });
                  }
                }}
                className="w-14 rounded border border-border-subtle bg-canvas px-1.5 py-0.5 text-right font-mono text-[11px] text-ink-primary tabular-nums outline-none focus:border-brand-primary"
              />
              <span className="font-mono">°C</span>
            </label>
          </div>

          <LiveWeatherSync
            onApplyWeather={(weather) =>
              onChange({
                ...values,
                climate_zone: weather.climate_zone,
                avg_ambient_temp_c: weather.temperature_c,
              })
            }
          />

          <div className="grid grid-cols-2 gap-2">
            {CLIMATE_OPTIONS.map((opt) => {
              const active = values.climate_zone === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() =>
                    onChange({
                      ...values,
                      climate_zone: opt.value,
                      avg_ambient_temp_c: opt.defaultTempC,
                    })
                  }
                  className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                    active
                      ? "border-brand-primary bg-brand-primary-soft text-brand-primary"
                      : "border-border-subtle bg-canvas text-ink-secondary hover:border-border-strong hover:text-ink-primary"
                  }`}
                >
                  <div className="text-xs font-medium">{opt.label}</div>
                  <div className="font-mono text-[10px] tabular-nums opacity-75">
                    {opt.tempLabel} avg
                  </div>
                </button>
              );
            })}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="seller-asking-price"
              className="inline-flex items-center gap-1 text-xs font-medium text-ink-primary"
            >
              <IndianRupee className="h-3.5 w-3.5 text-brand-primary" />
              Seller Asking Price
            </label>
            <div className="relative">
              <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 font-mono text-xs text-ink-muted">
                ₹
              </span>
              <input
                id="seller-asking-price"
                type="number"
                min={0}
                step={25000}
                placeholder="e.g. 1150000"
                value={values.asking_price ?? ""}
                onChange={(e) => {
                  const raw = e.target.value;
                  onChange({
                    ...values,
                    asking_price: raw === "" ? null : Math.max(0, Number(raw)),
                  });
                }}
                className="w-full rounded-lg border border-border-subtle bg-canvas py-2 pr-3 pl-7 font-mono text-xs font-medium text-ink-primary tabular-nums outline-none transition-colors focus:border-brand-primary"
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
