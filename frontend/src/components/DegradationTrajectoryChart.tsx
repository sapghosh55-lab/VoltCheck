"use client";

import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { DegradationForecastPoint } from "@/types/battery";

interface DegradationTrajectoryChartProps {
  currentSoh: number | null;
  forecast: DegradationForecastPoint[];
  nominalPackKwh: number;
  usableCapacityRatio: number;
  ratedRangeKm: number;
  isFetching: boolean;
}

interface ChartPoint {
  label: string;
  current_habit_soh: number;
  optimal_habit_soh: number;
}

interface TooltipProps {
  active?: boolean;
  payload?: Array<{
    name?: string;
    value?: number;
    color?: string;
  }>;
  label?: string;
}

function MinimalTooltip({ active, payload, label }: TooltipProps) {
  if (!active || !payload || payload.length === 0) return null;

  return (
    <div className="rounded-lg border border-border-subtle bg-surface p-3 text-xs shadow-sm tabular-nums">
      <p className="mb-1.5 font-semibold text-ink-primary">{label}</p>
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
              {typeof entry.value === "number" ? `${entry.value.toFixed(1)}%` : "—"}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DegradationTrajectoryChart({
  currentSoh,
  forecast,
  nominalPackKwh,
  usableCapacityRatio,
  ratedRangeKm,
  isFetching,
}: DegradationTrajectoryChartProps) {
  if (currentSoh === null || forecast.length === 0) {
    return <section className="ev-card h-80 animate-pulse rounded-xl p-6" />;
  }

  const data: ChartPoint[] = [
    {
      label: "Today",
      current_habit_soh: currentSoh,
      optimal_habit_soh: currentSoh,
    },
    ...forecast.map((pt) => ({
      label: `Year ${pt.year}`,
      current_habit_soh: pt.current_habit_soh,
      optimal_habit_soh: pt.optimal_habit_soh,
    })),
  ];

  const year5 = forecast[forecast.length - 1];
  const savedSohPct = Math.max(0, year5.optimal_habit_soh - year5.current_habit_soh);
  const savedKwh = (savedSohPct / 100) * nominalPackKwh * usableCapacityRatio;
  const savedKm = (savedSohPct / 100) * ratedRangeKm;

  return (
    <section
      className={`ev-card rounded-xl p-6 transition-opacity duration-150 ${
        isFetching ? "opacity-85" : "opacity-100"
      }`}
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-ink-primary">
            5-Year Degradation Trajectory
          </h2>
          <p className="text-xs text-ink-muted">
            Current Usage Habit vs. Optimized 80% Cap Habit (≤20% DC fast charge)
          </p>
        </div>

        <span className="rounded-full border border-teal-200 bg-brand-primary-soft px-3 py-1 font-mono text-[11px] font-medium text-brand-primary tabular-nums">
          Yr 5 saved: +{savedKwh.toFixed(2)} kWh (~{savedKm.toFixed(0)} km)
        </span>
      </div>

      <div className="w-full" style={{ height: 280 }}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={data}
            margin={{ top: 12, right: 16, left: -12, bottom: 4 }}
          >
            <defs>
              <linearGradient id="currentHabitFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#D97706" stopOpacity={0.18} />
                <stop offset="95%" stopColor="#D97706" stopOpacity={0.01} />
              </linearGradient>
            </defs>

            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
            <XAxis
              dataKey="label"
              tick={{ fill: "#64748B", fontSize: 11 }}
              axisLine={{ stroke: "#E2E8F0" }}
              tickLine={false}
            />
            <YAxis
              domain={[60, 100]}
              tickFormatter={(v: number) => `${v}%`}
              tick={{ fill: "#64748B", fontSize: 11 }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip content={<MinimalTooltip />} />
            <Legend wrapperStyle={{ fontSize: "12px", paddingTop: "8px" }} />

            <ReferenceLine
              y={70}
              stroke="#DC2626"
              strokeDasharray="4 4"
              label={{
                value: "Warranty Replacement Threshold (70%)",
                position: "insideBottomLeft",
                fill: "#DC2626",
                fontSize: 11,
              }}
            />

            <Area
              type="monotone"
              dataKey="current_habit_soh"
              name="Current Usage Habit"
              stroke="#D97706"
              strokeWidth={2.25}
              fill="url(#currentHabitFill)"
              dot={{ r: 3, fill: "#D97706" }}
              activeDot={{ r: 5 }}
            />

            <Line
              type="monotone"
              dataKey="optimal_habit_soh"
              name="Optimized 80% Cap Habit"
              stroke="#0D9488"
              strokeWidth={2.25}
              strokeDasharray="6 4"
              dot={{ r: 3, fill: "#0D9488" }}
              activeDot={{ r: 5 }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}
