"use client";

import { AlertTriangle, CheckCircle2, ShieldAlert } from "lucide-react";
import type { BuyerRating, EvaluationResponse } from "@/types/battery";

interface VerdictHeroCardProps {
  evaluation: EvaluationResponse | null;
  nominalPackKwh: number;
  vehicleDisplayName: string;
  isFetching: boolean;
}

const VERDICT_THEME: Record<
  BuyerRating,
  {
    badgeLabel: string;
    badgeClasses: string;
    accentColor: string;
    textAccent: string;
    icon: typeof CheckCircle2;
  }
> = {
  Buy: {
    badgeLabel: "BUY",
    badgeClasses: "border-teal-200 bg-verdict-buy-bg text-verdict-buy",
    accentColor: "#0D9488",
    textAccent: "text-verdict-buy",
    icon: CheckCircle2,
  },
  Negotiate: {
    badgeLabel: "NEGOTIATE",
    badgeClasses: "border-amber-200 bg-verdict-negotiate-bg text-verdict-negotiate",
    accentColor: "#D97706",
    textAccent: "text-verdict-negotiate",
    icon: AlertTriangle,
  },
  "Walk Away": {
    badgeLabel: "WALK AWAY",
    badgeClasses: "border-red-200 bg-verdict-walk-bg text-verdict-walk",
    accentColor: "#DC2626",
    textAccent: "text-verdict-walk",
    icon: ShieldAlert,
  },
};

function BatteryCellMatrixSvg({
  sohPct,
  fillHex,
}: {
  sohPct: number;
  fillHex: string;
}) {
  const totalCells = 20;
  const cellWidth = 17;
  const gap = 4;
  const height = 34;
  const totalWidth = totalCells * cellWidth + (totalCells - 1) * gap; // 416
  // 70% threshold aligns right after 14 cells (14 * 17 + 13.5 * 4)
  const thresholdX = 14 * (cellWidth + gap) - gap / 2;
  const activeCellsExact = (Math.max(0, Math.min(100, sohPct)) / 100) * totalCells;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] text-ink-muted tabular-nums">
        <span>20-Module Pack Capacity Matrix</span>
        <span className="font-mono">Each cell = 5% SoH</span>
      </div>

      <svg
        viewBox={`0 0 ${totalWidth} ${height + 16}`}
        className="w-full overflow-visible"
        role="img"
        aria-label={`Battery pack health matrix at ${sohPct.toFixed(1)} percent`}
      >
        <defs>
          <pattern
            id="degradedHatch"
            width="6"
            height="6"
            patternTransform="rotate(45 0 0)"
            patternUnits="userSpaceOnUse"
          >
            <rect width="6" height="6" fill="#F1F5F9" />
            <line x1="0" y1="0" x2="0" y2="6" stroke="#CBD5E1" strokeWidth="2" />
          </pattern>
        </defs>

        {Array.from({ length: totalCells }).map((_, idx) => {
          const x = idx * (cellWidth + gap);
          const cellProgress = Math.max(0, Math.min(1, activeCellsExact - idx));
          const isFullyActive = cellProgress >= 0.99;
          const isPartiallyActive = cellProgress > 0.05 && cellProgress < 0.99;

          return (
            <g key={idx}>
              {/* Degraded hatched background */}
              <rect
                x={x}
                y={2}
                width={cellWidth}
                height={height}
                rx={3}
                fill="url(#degradedHatch)"
                stroke="#E2E8F0"
                strokeWidth={1}
              />

              {/* Active capacity fill */}
              {isFullyActive && (
                <rect
                  x={x}
                  y={2}
                  width={cellWidth}
                  height={height}
                  rx={3}
                  fill={fillHex}
                />
              )}

              {isPartiallyActive && (
                <rect
                  x={x}
                  y={2}
                  width={Math.max(2, cellWidth * cellProgress)}
                  height={height}
                  rx={2.5}
                  fill={fillHex}
                />
              )}
            </g>
          );
        })}

        {/* 70% Warranty Threshold Marker */}
        <line
          x1={thresholdX}
          y1={-2}
          x2={thresholdX}
          y2={height + 6}
          stroke="#64748B"
          strokeWidth={1.5}
          strokeDasharray="3 2"
        />
        <text
          x={thresholdX}
          y={height + 15}
          textAnchor="middle"
          fill="#64748B"
          fontSize="10"
          fontFamily="var(--font-mono)"
        >
          70% Warranty
        </text>
      </svg>
    </div>
  );
}

export function VerdictHeroCard({
  evaluation,
  nominalPackKwh,
  vehicleDisplayName,
  isFetching,
}: VerdictHeroCardProps) {
  if (!evaluation) {
    return (
      <section className="ev-card h-56 animate-pulse rounded-xl p-6">
        <div className="h-4 w-40 rounded bg-surface-muted" />
        <div className="mt-4 h-10 w-32 rounded bg-surface-muted" />
        <div className="mt-6 h-10 w-full rounded bg-surface-muted" />
      </section>
    );
  }

  const sohPct = evaluation.predicted_soh_pct;
  const [ciLow, ciHigh] = evaluation.soh_confidence_interval;
  const halfBand = ((ciHigh - ciLow) / 2).toFixed(1);

  const sohColorHex =
    sohPct >= 88 ? "#0D9488" : sohPct >= 78 ? "#D97706" : "#DC2626";
  const sohTextClass =
    sohPct >= 88
      ? "text-verdict-buy"
      : sohPct >= 78
        ? "text-verdict-negotiate"
        : "text-verdict-walk";

  const theme = VERDICT_THEME[evaluation.buyer_verdict.rating];
  const VerdictIcon = theme.icon;
  const discountAbs = Math.abs(evaluation.buyer_verdict.adjusted_fair_value_delta);

  return (
    <section
      className={`ev-card rounded-xl p-6 transition-opacity duration-150 ${
        isFetching ? "opacity-85" : "opacity-100"
      }`}
    >
      <div className="grid grid-cols-1 gap-6 md:grid-cols-12 md:items-center">
        {/* Left Column: Battery SoH & 20-Segment SVG Matrix */}
        <div className="space-y-4 md:col-span-7 md:border-r md:border-border-subtle md:pr-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Estimated State of Health · {vehicleDisplayName}
              </p>
              <div className="mt-1.5 flex items-baseline gap-2.5 tabular-nums">
                <span className={`font-mono text-4xl font-bold tracking-tight ${sohTextClass}`}>
                  {sohPct.toFixed(1)}%
                </span>
                <span className="rounded-md border border-border-subtle bg-canvas px-2 py-0.5 font-mono text-xs font-medium text-ink-secondary">
                  ±{halfBand}%
                </span>
                <span className="font-mono text-xs text-ink-muted">
                  ({ciLow.toFixed(1)}–{ciHigh.toFixed(1)}%)
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-right tabular-nums">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Usable Energy
              </div>
              <div className="font-mono text-sm font-semibold text-ink-primary">
                {evaluation.estimated_usable_kwh.toFixed(1)}{" "}
                <span className="font-normal text-ink-muted">
                  / {nominalPackKwh.toFixed(1)} kWh
                </span>
              </div>
            </div>
          </div>

          <BatteryCellMatrixSvg sohPct={sohPct} fillHex={sohColorHex} />
        </div>

        {/* Right Column: Buyer Decision & Valuation */}
        <div className="flex flex-col justify-between space-y-4 md:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
              Buyer Verdict
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-xs font-bold tracking-wide ${theme.badgeClasses}`}
            >
              <VerdictIcon className="h-3.5 w-3.5" />
              {theme.badgeLabel}
            </span>
          </div>

          <p className="text-sm leading-relaxed text-ink-secondary">
            {evaluation.buyer_verdict.summary}
          </p>

          <div className="grid grid-cols-2 gap-3 rounded-lg border border-border-subtle bg-canvas p-3 tabular-nums">
            <div>
              <div className="text-[11px] font-medium text-ink-muted">
                Pack Replacement Risk
              </div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-ink-primary">
                {evaluation.buyer_verdict.estimated_pack_replacement_risk}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-medium text-ink-muted">
                Valuation Adjustment
              </div>
              <div className={`mt-0.5 font-mono text-sm font-bold ${theme.textAccent}`}>
                {discountAbs > 0
                  ? `-₹${Math.round(discountAbs).toLocaleString("en-IN")}`
                  : "Fairly Priced"}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
