"use client";

import { Compass, Snowflake, TreePine, Zap } from "lucide-react";
import type { RangeStandard, RealWorldRangeKm } from "@/types/battery";

interface RealWorldRangeGridProps {
  rangeKm: RealWorldRangeKm | null;
  ratedRangeKm: number;
  rangeStandard: RangeStandard;
  isFetching: boolean;
}

export function RealWorldRangeGrid({
  rangeKm,
  ratedRangeKm,
  rangeStandard,
  isFetching,
}: RealWorldRangeGridProps) {
  if (!rangeKm) {
    return <section className="ev-card h-44 animate-pulse rounded-xl p-6" />;
  }

  const modes = [
    {
      key: "combined",
      label: "Combined",
      subtitle: "Mixed daily cycle",
      km: rangeKm.combined,
      icon: Zap,
    },
    {
      key: "city",
      label: "City",
      subtitle: "Urban regen braking",
      km: rangeKm.city,
      icon: TreePine,
    },
    {
      key: "highway",
      label: "Highway",
      subtitle: "Sustained 100 km/h",
      km: rangeKm.highway,
      icon: Compass,
    },
    {
      key: "extreme_weather",
      label: "Extreme Weather",
      subtitle: "Peak HVAC / cold soak",
      km: rangeKm.extreme_weather,
      icon: Snowflake,
    },
  ] as const;

  return (
    <section
      className={`ev-card rounded-xl p-6 transition-opacity duration-150 ${
        isFetching ? "opacity-85" : "opacity-100"
      }`}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-ink-primary">
            Real-World Driving Range Retention
          </h2>
          <p className="text-xs text-ink-muted">
            Adjusted for usable kWh, HVAC thermal draw, and internal impedance losses
          </p>
        </div>

        <span className="rounded-md border border-border-subtle bg-canvas px-2.5 py-1 font-mono text-xs text-ink-secondary tabular-nums">
          Factory {rangeStandard}:{" "}
          <strong className="text-ink-primary">{ratedRangeKm} km</strong>
        </span>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {modes.map((mode) => {
          const Icon = mode.icon;
          const retentionPct = Math.round((mode.km / ratedRangeKm) * 100);
          const barWidthPct = Math.min(100, Math.max(4, retentionPct));

          const toneBar =
            retentionPct >= 82
              ? "bg-verdict-buy"
              : retentionPct >= 68
                ? "bg-verdict-negotiate"
                : "bg-verdict-walk";
          const toneText =
            retentionPct >= 82
              ? "text-verdict-buy"
              : retentionPct >= 68
                ? "text-verdict-negotiate"
                : "text-verdict-walk";

          return (
            <div
              key={mode.key}
              className="rounded-lg border border-border-subtle bg-canvas p-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Icon className="h-4 w-4 text-brand-primary" />
                  <div>
                    <div className="text-xs font-semibold text-ink-primary">
                      {mode.label}
                    </div>
                    <div className="text-[11px] text-ink-muted">{mode.subtitle}</div>
                  </div>
                </div>

                <div className="text-right tabular-nums">
                  <div className="font-mono text-lg font-bold text-ink-primary">
                    {Math.round(mode.km)}{" "}
                    <span className="text-xs font-normal text-ink-muted">km</span>
                  </div>
                </div>
              </div>

              <div className="mt-3 space-y-1.5">
                <div className="h-2 w-full overflow-hidden rounded-full bg-border-subtle">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${toneBar}`}
                    style={{ width: `${barWidthPct}%` }}
                  />
                </div>
                <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                  <span className="text-ink-muted">vs. {ratedRangeKm} km sticker</span>
                  <span className={`font-semibold ${toneText}`}>
                    {retentionPct}% of sticker
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
