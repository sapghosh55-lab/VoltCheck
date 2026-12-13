"use client";

import { useState } from "react";
import { Award, Check, Copy, Printer, ShieldCheck, X } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { computePeerPercentile } from "@/lib/api";
import { evaluateEdgeFallback } from "@/lib/edgeFallbackModel";
import type {
  BatteryChemistry,
  ClimateZone,
  CohortBenchmarksResponse,
  EvaluationRequest,
  EvaluationResponse,
} from "@/types/battery";

export interface PassportPayload {
  v: 1;
  issuedAt: string;
  request: EvaluationRequest;
  evaluation: EvaluationResponse;
}

interface CompactPassportV2 {
  v: 2;
  t: string;
  s: [string, BatteryChemistry, number, number, number | null, number];
  u: [number, number, number, number, ClimateZone, number, number | null];
  r: [number, number, number, number];
}

function toBase64Url(json: string): string {
  const bytes = new TextEncoder().encode(json);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(token: string): string {
  const padded =
    token.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (token.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function encodePassportToken(payload: PassportPayload): string {
  const { request, evaluation, issuedAt } = payload;
  const specs = request.vehicle_specs;
  const compact: CompactPassportV2 = {
    v: 2,
    t: issuedAt.slice(0, 19) + "Z",
    s: [
      specs.name.slice(0, 64),
      specs.chemistry,
      specs.nominal_kwh,
      specs.rated_range_km,
      specs.efficiency_wh_per_km ?? null,
      specs.pack_replacement_cost,
    ],
    u: [
      request.vehicle_age_years,
      request.odometer_km,
      request.dc_fast_charge_pct,
      request.avg_charge_limit_pct,
      request.climate_zone,
      request.avg_ambient_temp_c,
      request.asking_price ?? null,
    ],
    r: [
      evaluation.predicted_soh_pct,
      evaluation.soh_confidence_interval[0],
      evaluation.soh_confidence_interval[1],
      evaluation.estimated_usable_kwh,
    ],
  };
  return toBase64Url(JSON.stringify(compact));
}

export function decodePassportToken(token: string): PassportPayload | null {
  try {
    const json = fromBase64Url(token);
    const parsed = JSON.parse(json) as PassportPayload | CompactPassportV2;

    if (parsed && parsed.v === 2 && Array.isArray(parsed.s) && Array.isArray(parsed.u)) {
      const [name, chemistry, nominal_kwh, rated_range_km, efficiency_wh_per_km, pack_replacement_cost] =
        parsed.s;
      const [
        vehicle_age_years,
        odometer_km,
        dc_fast_charge_pct,
        avg_charge_limit_pct,
        climate_zone,
        avg_ambient_temp_c,
        asking_price,
      ] = parsed.u;

      const request: EvaluationRequest = {
        vehicle_specs: {
          name,
          chemistry,
          nominal_kwh,
          rated_range_km,
          efficiency_wh_per_km,
          pack_replacement_cost,
        },
        vehicle_age_years,
        odometer_km,
        dc_fast_charge_pct,
        avg_charge_limit_pct,
        climate_zone,
        avg_ambient_temp_c,
        asking_price,
      };

      const reconstructed = evaluateEdgeFallback(request);
      if (Array.isArray(parsed.r) && parsed.r.length === 4) {
        reconstructed.predicted_soh_pct = parsed.r[0];
        reconstructed.soh_confidence_interval = [parsed.r[1], parsed.r[2]];
        reconstructed.estimated_usable_kwh = parsed.r[3];
      }

      return {
        v: 1,
        issuedAt: parsed.t || new Date().toISOString(),
        request,
        evaluation: reconstructed,
      };
    }

    if (
      parsed &&
      parsed.v === 1 &&
      parsed.request &&
      parsed.request.vehicle_specs &&
      parsed.evaluation &&
      typeof parsed.evaluation.predicted_soh_pct === "number"
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

interface BatteryPassportModalProps {
  isOpen: boolean;
  request: EvaluationRequest;
  evaluation: EvaluationResponse | null;
  benchmarks: CohortBenchmarksResponse | null;
  issuedAt: string;
  onClose: () => void;
}

export function BatteryPassportModal({
  isOpen,
  request,
  evaluation,
  benchmarks,
  issuedAt,
  onClose,
}: BatteryPassportModalProps) {
  const [copied, setCopied] = useState(false);

  if (!isOpen || !evaluation) return null;

  const token = encodePassportToken({
    v: 1,
    issuedAt,
    request,
    evaluation,
  });

  const shareUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}${window.location.pathname}?passport=${token}`
      : `?passport=${token}`;

  const peer = computePeerPercentile(
    evaluation.predicted_soh_pct,
    request.vehicle_specs.chemistry,
    request.odometer_km,
    benchmarks
  );

  const remYears = Math.max(0, 8 - request.vehicle_age_years);
  const remKm = Math.max(0, 160000 - request.odometer_km);
  const inWarranty = remYears > 0 && remKm > 0;

  const certId = `VC-${token.slice(0, 8).toUpperCase()}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked in non-HTTPS contexts
    }
  };

  return (
    <div
      className="passport-print-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Digital Battery Passport Certificate"
    >
      <div className="passport-print-sheet flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface shadow-2xl">
        {/* Modal Action Toolbar (hidden when printing) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-canvas px-6 py-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-ink-primary">
            <ShieldCheck className="h-4 w-4 text-brand-primary" />
            Digital Battery Passport · Pre-Purchase Inspection Certificate
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs font-medium text-ink-primary hover:bg-canvas"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-brand-primary" />
                  Copied Link
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy Share URL
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-primary px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700"
            >
              <Printer className="h-3.5 w-3.5" />
              Print Certificate
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close certificate"
              className="rounded-lg border border-border-subtle bg-surface p-1.5 text-ink-secondary hover:bg-canvas hover:text-ink-primary"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Printable Official Certificate Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-6 sm:p-8">
          {/* Official Header + QR Code */}
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border-subtle pb-5">
            <div className="space-y-1.5">
              <div className="font-mono text-[11px] font-semibold uppercase tracking-widest text-brand-primary">
                VoltCheck {"//"} Certified Pre-Purchase Battery Audit
              </div>
              <h2 className="text-xl font-bold tracking-tight text-ink-primary">
                {request.vehicle_specs.name}
              </h2>
              <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-ink-secondary tabular-nums">
                <span>Certificate ID: {certId}</span>
                <span>·</span>
                <span>Issued: {new Date(issuedAt).toLocaleDateString()}</span>
                <span>·</span>
                <span>
                  {request.vehicle_specs.chemistry} ({request.vehicle_specs.nominal_kwh} kWh)
                </span>
              </div>
            </div>

            <div className="flex flex-col items-center rounded-lg border border-border-subtle bg-canvas p-2.5">
              <QRCodeSVG
                value={shareUrl.length <= 2200 ? shareUrl : `?passport=${token}`}
                size={96}
                level="L"
                bgColor="#F8FAFC"
                fgColor="#0F172A"
              />
              <span className="mt-1 font-mono text-[9px] text-ink-muted">
                Scan to restore report
              </span>
            </div>
          </div>

          {/* Core Metrics + Peer Percentile + OEM Warranty */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-lg border border-border-subtle bg-canvas p-4 tabular-nums">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                Verified State of Health
              </div>
              <div className="mt-1 font-mono text-3xl font-bold text-brand-primary">
                {evaluation.predicted_soh_pct.toFixed(1)}%
              </div>
              <div className="mt-1 font-mono text-[11px] text-ink-secondary">
                80% PI: {evaluation.soh_confidence_interval[0].toFixed(1)}%–
                {evaluation.soh_confidence_interval[1].toFixed(1)}%
              </div>
            </div>

            <div className="rounded-lg border border-border-subtle bg-canvas p-4 tabular-nums">
              <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                <span>Peer Cohort Rank</span>
                <Award className="h-3.5 w-3.5 text-brand-primary" />
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-ink-primary">
                {peer.percentile}th Percentile
              </div>
              <div className="mt-1 text-[11px] text-ink-secondary">
                vs. {request.vehicle_specs.chemistry} packs @ {(peer.bracketKm / 1000).toFixed(0)}k
                km (median {peer.medianSoh.toFixed(1)}%)
              </div>
            </div>

            <div className="rounded-lg border border-border-subtle bg-canvas p-4 tabular-nums">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                OEM Warranty Buffer (8y / 160k)
              </div>
              <div className="mt-1.5">
                <span
                  className={`inline-flex rounded-full border px-2.5 py-0.5 font-mono text-xs font-bold ${
                    inWarranty
                      ? "border-teal-200 bg-brand-primary-soft text-brand-primary"
                      : "border-red-200 bg-verdict-walk-bg text-verdict-walk"
                  }`}
                >
                  {inWarranty ? "IN OEM WARRANTY" : "WARRANTY EXPIRED"}
                </span>
              </div>
              <div className="mt-1.5 font-mono text-[11px] text-ink-secondary">
                {remYears.toFixed(1)} yrs · {remKm.toLocaleString()} km remaining
              </div>
            </div>
          </div>

          {/* Usable Energy & Real-World Range Summary */}
          <div className="grid grid-cols-2 gap-3 rounded-lg border border-border-subtle p-4 text-xs tabular-nums sm:grid-cols-5">
            <div>
              <div className="text-ink-muted">Usable Capacity</div>
              <div className="font-mono text-sm font-bold text-ink-primary">
                {evaluation.estimated_usable_kwh.toFixed(1)} /{" "}
                {request.vehicle_specs.nominal_kwh.toFixed(1)} kWh
              </div>
            </div>
            <div>
              <div className="text-ink-muted">Combined Range</div>
              <div className="font-mono text-sm font-bold text-ink-primary">
                {Math.round(evaluation.real_world_range_km.combined)} km
              </div>
            </div>
            <div>
              <div className="text-ink-muted">City Range</div>
              <div className="font-mono text-sm font-semibold text-ink-primary">
                {Math.round(evaluation.real_world_range_km.city)} km
              </div>
            </div>
            <div>
              <div className="text-ink-muted">Highway Range</div>
              <div className="font-mono text-sm font-semibold text-ink-primary">
                {Math.round(evaluation.real_world_range_km.highway)} km
              </div>
            </div>
            <div>
              <div className="text-ink-muted">Extreme Weather</div>
              <div className="font-mono text-sm font-semibold text-ink-primary">
                {Math.round(evaluation.real_world_range_km.extreme_weather)} km
              </div>
            </div>
          </div>

          {/* Valuation Verdict + Top Drivers */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-lg border border-border-subtle p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  Official Buyer Verdict
                </span>
                <span className="font-mono text-xs font-bold text-ink-primary">
                  {evaluation.buyer_verdict.rating.toUpperCase()}
                </span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
                {evaluation.buyer_verdict.summary}
              </p>
              <div className="mt-3 flex items-center justify-between border-t border-border-subtle pt-2 font-mono text-xs tabular-nums">
                <span className="text-ink-muted">Fair-Value Adjustment</span>
                <span className="font-bold text-ink-primary">
                  {evaluation.buyer_verdict.adjusted_fair_value_delta < 0
                    ? `-₹${Math.round(Math.abs(evaluation.buyer_verdict.adjusted_fair_value_delta)).toLocaleString("en-IN")}`
                    : "₹0 (Fairly Priced)"}
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-border-subtle p-4">
              <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Key Degradation Drivers (SHAP)
              </div>
              <ul className="space-y-1.5 text-[11px] tabular-nums">
                {evaluation.shap_drivers.slice(0, 4).map((d) => (
                  <li key={d.feature} className="flex items-center justify-between gap-2">
                    <span className="truncate text-ink-secondary">{d.feature}</span>
                    <span
                      className={`font-mono font-semibold ${
                        d.impact_pct >= 0 ? "text-verdict-buy" : "text-verdict-walk"
                      }`}
                    >
                      {d.impact_pct >= 0
                        ? `+${d.impact_pct.toFixed(2)}%`
                        : `${d.impact_pct.toFixed(2)}%`}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
