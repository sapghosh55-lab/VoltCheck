"use client";

import { GitCompareArrows, Trash2, Trophy, X } from "lucide-react";
import type {
  BatteryChemistry,
  CompareResponse,
  EvaluationRequest,
  EvaluationResponse,
} from "@/types/battery";

export interface PinnedListing {
  id: string;
  label: string;
  vehicleDisplayName: string;
  chemistry: BatteryChemistry;
  nominalPackKwh: number;
  request: EvaluationRequest;
  evaluation: EvaluationResponse;
}

interface CompareModalDrawerProps {
  isOpen: boolean;
  pinnedListings: PinnedListing[];
  backendComparison: CompareResponse | null;
  isSyncingCompare: boolean;
  onClose: () => void;
  onRemove: (id: string) => void;
  onClearAll: () => void;
}

function formatPricePerKwh(
  askingPrice: number | null | undefined,
  usableKwh: number
): string {
  if (
    askingPrice === null ||
    askingPrice === undefined ||
    askingPrice <= 0 ||
    usableKwh <= 0
  ) {
    return "N/A";
  }
  return `₹${Math.round(askingPrice / usableKwh).toLocaleString("en-IN")}`;
}

export function CompareModalDrawer({
  isOpen,
  pinnedListings,
  backendComparison,
  isSyncingCompare,
  onClose,
  onRemove,
  onClearAll,
}: CompareModalDrawerProps) {
  if (!isOpen) return null;

  const recommendedIndex =
    backendComparison?.recommended_index ??
    (pinnedListings.length > 0
      ? pinnedListings.reduce((bestIdx, item, idx, arr) => {
          return item.evaluation.predicted_soh_pct >
            arr[bestIdx].evaluation.predicted_soh_pct
            ? idx
            : bestIdx;
        }, 0)
      : -1);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/25 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Compare pinned EV listings"
    >
      <div className="flex h-full w-full max-w-4xl flex-col border-l border-border-subtle bg-surface shadow-xl">
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-border-subtle px-6 py-4">
          <div className="flex items-center gap-2.5">
            <GitCompareArrows className="h-5 w-5 text-brand-primary" />
            <div>
              <h2 className="text-base font-semibold text-ink-primary">
                Compare Pinned Listings ({pinnedListings.length}/3)
              </h2>
              <p className="text-xs text-ink-muted">
                Side-by-side SoH %, Usable kWh, Real-World Range, Price / Usable kWh, and Verdict
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {pinnedListings.length > 0 && (
              <button
                type="button"
                onClick={onClearAll}
                className="rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-canvas hover:text-verdict-walk"
              >
                Clear All
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close compare drawer"
              className="rounded-lg border border-border-subtle p-1.5 text-ink-secondary transition-colors hover:bg-canvas hover:text-ink-primary"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Drawer Content */}
        <div className="flex-1 overflow-y-auto p-6">
          {pinnedListings.length === 0 ? (
            <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-dashed border-border-strong bg-canvas p-8 text-center">
              <GitCompareArrows className="h-8 w-8 text-ink-muted" />
              <p className="mt-3 text-sm font-semibold text-ink-primary">
                No vehicles pinned yet
              </p>
              <p className="mt-1 max-w-sm text-xs text-ink-muted">
                Configure an EV in the left rail and click &ldquo;Pin Listing&rdquo; to compare
                up to 3 used EV candidates side-by-side.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {(backendComparison?.comparison_summary || isSyncingCompare) && (
                <div className="flex items-center gap-2.5 rounded-lg border border-teal-200 bg-brand-primary-soft px-4 py-3 text-xs text-ink-primary">
                  <Trophy className="h-4 w-4 shrink-0 text-brand-primary" />
                  <span>
                    {isSyncingCompare
                      ? "Evaluating side-by-side ranking via /api/v1/compare..."
                      : backendComparison?.comparison_summary}
                  </span>
                </div>
              )}

              <div className="overflow-x-auto rounded-xl border border-border-subtle bg-surface">
                <table className="w-full min-w-[600px] border-collapse text-left text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-border-subtle bg-canvas">
                      <th className="w-44 px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                        Metric
                      </th>
                      {pinnedListings.map((item, idx) => {
                        const isBest = idx === recommendedIndex && pinnedListings.length > 1;
                        return (
                          <th key={item.id} className="px-4 py-3 align-top">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                {isBest && (
                                  <span className="mb-1 inline-flex items-center gap-1 rounded-full bg-brand-primary px-2 py-0.5 text-[10px] font-semibold text-white">
                                    <Trophy className="h-2.5 w-2.5" /> Best Pick
                                  </span>
                                )}
                                <div className="text-sm font-semibold text-ink-primary">
                                  {item.label}
                                </div>
                                <div className="font-mono text-[11px] font-normal text-ink-muted">
                                  {item.chemistry} · {item.nominalPackKwh.toFixed(1)} kWh
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => onRemove(item.id)}
                                aria-label={`Remove ${item.label}`}
                                className="rounded p-1 text-ink-muted hover:bg-surface-muted hover:text-verdict-walk"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-border-subtle">
                    <tr>
                      <td className="px-4 py-3 font-medium text-ink-secondary">
                        Predicted SoH %
                      </td>
                      {pinnedListings.map((item) => (
                        <td
                          key={item.id}
                          className="px-4 py-3 font-mono text-sm font-bold text-ink-primary"
                        >
                          {item.evaluation.predicted_soh_pct.toFixed(1)}%
                        </td>
                      ))}
                    </tr>

                    <tr>
                      <td className="px-4 py-3 font-medium text-ink-secondary">
                        Usable Capacity
                      </td>
                      {pinnedListings.map((item) => (
                        <td
                          key={item.id}
                          className="px-4 py-3 font-mono font-medium text-ink-primary"
                        >
                          {item.evaluation.estimated_usable_kwh.toFixed(1)} /{" "}
                          {item.nominalPackKwh.toFixed(1)} kWh
                        </td>
                      ))}
                    </tr>

                    <tr>
                      <td className="px-4 py-3 font-medium text-ink-secondary">
                        Combined Real-World Range
                      </td>
                      {pinnedListings.map((item) => (
                        <td
                          key={item.id}
                          className="px-4 py-3 font-mono font-semibold text-brand-primary"
                        >
                          {Math.round(item.evaluation.real_world_range_km.combined)} km
                        </td>
                      ))}
                    </tr>

                    <tr>
                      <td className="px-4 py-3 font-medium text-ink-secondary">
                        City / Highway Range
                      </td>
                      {pinnedListings.map((item) => (
                        <td key={item.id} className="px-4 py-3 font-mono text-ink-secondary">
                          {Math.round(item.evaluation.real_world_range_km.city)} /{" "}
                          {Math.round(item.evaluation.real_world_range_km.highway)} km
                        </td>
                      ))}
                    </tr>

                    <tr>
                      <td className="px-4 py-3 font-medium text-ink-secondary">
                        Effective Price / Usable kWh
                      </td>
                      {pinnedListings.map((item) => (
                        <td
                          key={item.id}
                          className="px-4 py-3 font-mono font-semibold text-ink-primary"
                        >
                          {formatPricePerKwh(
                            item.request.asking_price,
                            item.evaluation.estimated_usable_kwh
                          )}
                        </td>
                      ))}
                    </tr>

                    <tr>
                      <td className="px-4 py-3 font-medium text-ink-secondary">
                        Age · Mileage · DC%
                      </td>
                      {pinnedListings.map((item) => (
                        <td key={item.id} className="px-4 py-3 font-mono text-ink-secondary">
                          {item.request.vehicle_age_years}y ·{" "}
                          {item.request.odometer_km.toLocaleString()} km ·{" "}
                          {Math.round(item.request.dc_fast_charge_pct)}% DC
                        </td>
                      ))}
                    </tr>

                    <tr>
                      <td className="px-4 py-3 font-medium text-ink-secondary">
                        Buyer Verdict
                      </td>
                      {pinnedListings.map((item) => {
                        const rating = item.evaluation.buyer_verdict.rating;
                        const badgeClass =
                          rating === "Buy"
                            ? "border-teal-200 bg-verdict-buy-bg text-verdict-buy"
                            : rating === "Negotiate"
                              ? "border-amber-200 bg-verdict-negotiate-bg text-verdict-negotiate"
                              : "border-red-200 bg-verdict-walk-bg text-verdict-walk";
                        return (
                          <td key={item.id} className="px-4 py-3">
                            <span
                              className={`inline-flex rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${badgeClass}`}
                            >
                              {rating.toUpperCase()}
                            </span>
                          </td>
                        );
                      })}
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
