"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { ShapDriver } from "@/types/battery";

interface ShapExplainabilityCardProps {
  drivers: ShapDriver[];
  isFetching: boolean;
}

interface ShapTooltipProps {
  active?: boolean;
  payload?: Array<{
    payload?: ShapDriver;
  }>;
}

function ShapTooltip({ active, payload }: ShapTooltipProps) {
  const item = payload?.[0]?.payload;
  if (!active || !item) return null;

  return (
    <div className="max-w-xs rounded-lg border border-border-subtle bg-surface p-3 text-xs shadow-sm">
      <div className="flex items-center justify-between gap-3 tabular-nums">
        <span className="font-semibold text-ink-primary">{item.feature}</span>
        <span
          className={`font-mono font-semibold ${
            item.impact_pct >= 0 ? "text-verdict-buy" : "text-red-500"
          }`}
        >
          {item.impact_pct >= 0
            ? `+${item.impact_pct.toFixed(2)}%`
            : `${item.impact_pct.toFixed(2)}%`}
        </span>
      </div>
      <p className="mt-1 leading-relaxed text-ink-secondary">{item.explanation}</p>
    </div>
  );
}

export function ShapExplainabilityCard({
  drivers,
  isFetching,
}: ShapExplainabilityCardProps) {
  if (drivers.length === 0) {
    return <section className="ev-card h-80 animate-pulse rounded-xl p-6" />;
  }

  const maxAbs = Math.max(1, ...drivers.map((d) => Math.abs(d.impact_pct)));
  const domainLimit = Math.ceil(maxAbs * 1.2 * 10) / 10;

  return (
    <section
      className={`ev-card rounded-xl p-6 transition-opacity duration-150 ${
        isFetching ? "opacity-85" : "opacity-100"
      }`}
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-ink-primary">
            SHAP Feature Impact Waterfall
          </h2>
          <p className="text-xs text-ink-muted">
            Per-factor percentage-point SoH attribution from TreeExplainer
          </p>
        </div>

        <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
          <span className="inline-flex items-center gap-1.5 text-verdict-buy">
            <span className="h-2.5 w-2.5 rounded-xs bg-[#0D9488]" />
            Protective
          </span>
          <span className="inline-flex items-center gap-1.5 text-red-500">
            <span className="h-2.5 w-2.5 rounded-xs bg-[#EF4444]" />
            Degrading
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 xl:items-center">
        {/* Diverging Horizontal Bar Chart */}
        <div className="xl:col-span-6" style={{ height: 220 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={drivers}
              layout="vertical"
              margin={{ top: 4, right: 16, left: 8, bottom: 4 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="#E2E8F0"
                horizontal={false}
              />
              <XAxis
                type="number"
                domain={[-domainLimit, domainLimit]}
                tickFormatter={(v: number) => `${v > 0 ? `+${v}` : v}%`}
                tick={{ fill: "#64748B", fontSize: 11 }}
                axisLine={{ stroke: "#E2E8F0" }}
                tickLine={false}
              />
              <YAxis
                type="category"
                dataKey="feature"
                width={132}
                tick={{ fill: "#0F172A", fontSize: 11, fontWeight: 500 }}
                axisLine={false}
                tickLine={false}
              />
              <ReferenceLine x={0} stroke="#94A3B8" strokeWidth={1.25} />
              <Tooltip content={<ShapTooltip />} cursor={{ fill: "#F1F5F9" }} />
              <Bar dataKey="impact_pct" radius={[4, 4, 4, 4]} barSize={18}>
                {drivers.map((driver) => (
                  <Cell
                    key={driver.feature}
                    fill={driver.impact_pct >= 0 ? "#0D9488" : "#EF4444"}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Structured Factor List */}
        <ul className="space-y-2 xl:col-span-6">
          {drivers.map((driver) => (
            <li
              key={driver.feature}
              className="flex items-start justify-between gap-3 rounded-lg border border-border-subtle bg-canvas px-3 py-2.5 text-xs"
            >
              <div className="space-y-0.5">
                <div className="font-semibold text-ink-primary">{driver.feature}</div>
                <p className="leading-relaxed text-ink-secondary">
                  {driver.explanation}
                </p>
              </div>
              <span
                className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-xs font-semibold tabular-nums ${
                  driver.impact_pct >= 0
                    ? "bg-brand-primary-soft text-verdict-buy"
                    : "bg-verdict-walk-bg text-red-500"
                }`}
              >
                {driver.impact_pct >= 0
                  ? `+${driver.impact_pct.toFixed(2)}%`
                  : `${driver.impact_pct.toFixed(2)}%`}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
