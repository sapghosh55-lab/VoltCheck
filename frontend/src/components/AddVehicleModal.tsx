"use client";

import { useEffect, useState } from "react";
import { BatteryCharging, Plus, RotateCcw, X } from "lucide-react";
import type { BatteryChemistry, VehicleSpecs } from "@/types/battery";

interface AddVehicleModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (specs: VehicleSpecs) => void;
}

const CHEMISTRY_INFO: Record<BatteryChemistry, string> = {
  LFP: "Highest cycle longevity (2,500+ cycles) & thermal stability; tolerant of 100% daily charging.",
  NMC: "High energy density & cold performance (~1,500 cycles); best preserved with an 80% daily cap.",
  NCA: "Maximum energy density (~1,200 cycles); sensitive to sustained high-SoC storage & extreme heat.",
};

export function AddVehicleModal({ isOpen, onClose, onSave }: AddVehicleModalProps) {
  const [name, setName] = useState("BYD Atto 3 Extended");
  const [chemistry, setChemistry] = useState<BatteryChemistry>("LFP");
  const [nominalKwh, setNominalKwh] = useState<number>(60.5);
  const [ratedRangeKm, setRatedRangeKm] = useState<number>(420);
  const [efficiencyOverride, setEfficiencyOverride] = useState<number | null>(null);
  const [packCost, setPackCost] = useState<number>(1150000);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setError(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const autoEfficiencyWhPerKm =
    nominalKwh > 0 && ratedRangeKm > 0
      ? Number(((nominalKwh * 1000) / ratedRangeKm).toFixed(2))
      : 0;

  const effectiveEfficiency = efficiencyOverride ?? autoEfficiencyWhPerKm;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Please enter a Vehicle Make & Model name.");
      return;
    }
    if (Number.isNaN(nominalKwh) || nominalKwh < 10 || nominalKwh > 200) {
      setError("Nominal Pack Capacity must be between 10.0 and 200.0 kWh.");
      return;
    }
    if (Number.isNaN(ratedRangeKm) || ratedRangeKm < 50 || ratedRangeKm > 1000) {
      setError("Factory Rated Range must be between 50 and 1,000 km.");
      return;
    }
    if (Number.isNaN(effectiveEfficiency) || effectiveEfficiency <= 0 || effectiveEfficiency > 600) {
      setError("Rated Efficiency must be between 1 and 600 Wh/km.");
      return;
    }
    if (Number.isNaN(packCost) || packCost <= 0) {
      setError("Estimated Replacement Pack Cost must be greater than 0.");
      return;
    }

    onSave({
      name: trimmedName,
      chemistry,
      nominal_kwh: Number(nominalKwh.toFixed(2)),
      rated_range_km: Number(ratedRangeKm.toFixed(1)),
      efficiency_wh_per_km: Number(effectiveEfficiency.toFixed(2)),
      pack_replacement_cost: Number(packCost),
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Add Custom Vehicle to Garage"
    >
      <div className="w-full max-w-lg rounded-xl border border-border-subtle bg-surface shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand-primary-soft text-brand-primary">
              <BatteryCharging className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-ink-primary">
                Add Custom Vehicle to My Garage
              </h2>
              <p className="text-xs text-ink-muted">
                Saved locally in browser &amp; evaluated directly by the ML engine
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg border border-border-subtle p-1.5 text-ink-secondary hover:bg-canvas hover:text-ink-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {error && (
            <div className="rounded-lg border border-red-200 bg-verdict-walk-bg px-3 py-2 text-xs font-medium text-verdict-walk">
              {error}
            </div>
          )}

          {/* Vehicle Make & Model */}
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-ink-primary">
              Vehicle Make &amp; Model
            </span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., BYD Atto 3 or Tata Tiago EV LR"
              className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-sm text-ink-primary outline-none focus:border-brand-primary"
            />
          </label>

          {/* Battery Chemistry Segmented Selector */}
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-ink-primary">
              Battery Chemistry
            </span>
            <div className="grid grid-cols-3 gap-2">
              {(["LFP", "NMC", "NCA"] as const).map((chem) => (
                <button
                  key={chem}
                  type="button"
                  onClick={() => setChemistry(chem)}
                  className={`rounded-lg border py-2 font-mono text-xs font-semibold transition-colors ${
                    chemistry === chem
                      ? "border-brand-primary bg-brand-primary-soft text-brand-primary"
                      : "border-border-subtle bg-canvas text-ink-secondary hover:text-ink-primary"
                  }`}
                >
                  {chem}
                </button>
              ))}
            </div>
            <p className="text-[11px] leading-relaxed text-ink-muted">
              {CHEMISTRY_INFO[chemistry]}
            </p>
          </div>

          {/* Nominal Capacity & Factory Rated Range */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-ink-primary">
                Nominal Pack Capacity (kWh)
              </span>
              <input
                type="number"
                min={10}
                max={200}
                step={0.1}
                value={nominalKwh}
                onChange={(e) => setNominalKwh(Number(e.target.value))}
                className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 font-mono text-sm text-ink-primary tabular-nums outline-none focus:border-brand-primary"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-ink-primary">
                Factory Rated Range (km)
              </span>
              <input
                type="number"
                min={50}
                max={1000}
                step={1}
                value={ratedRangeKm}
                onChange={(e) => setRatedRangeKm(Number(e.target.value))}
                className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 font-mono text-sm text-ink-primary tabular-nums outline-none focus:border-brand-primary"
              />
            </label>
          </div>

          {/* Rated Efficiency & Replacement Cost */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="custom-efficiency-input"
                  className="text-xs font-medium text-ink-primary"
                >
                  Rated Efficiency (Wh/km)
                </label>
                {efficiencyOverride !== null && (
                  <button
                    type="button"
                    onClick={() => setEfficiencyOverride(null)}
                    className="inline-flex items-center gap-1 text-[10px] font-medium text-brand-primary hover:underline"
                  >
                    <RotateCcw className="h-2.5 w-2.5" /> Auto
                  </button>
                )}
              </div>
              <input
                id="custom-efficiency-input"
                type="number"
                min={50}
                max={600}
                step={0.5}
                value={effectiveEfficiency}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setEfficiencyOverride(Number.isNaN(val) ? null : val);
                }}
                className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 font-mono text-sm text-ink-primary tabular-nums outline-none focus:border-brand-primary"
              />
            </div>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-ink-primary">
                Est. Replacement Cost (₹)
              </span>
              <input
                type="number"
                min={50000}
                step={25000}
                value={packCost}
                onChange={(e) => setPackCost(Number(e.target.value))}
                className="w-full rounded-lg border border-border-subtle bg-canvas px-3 py-2 font-mono text-sm text-ink-primary tabular-nums outline-none focus:border-brand-primary"
              />
            </label>
          </div>

          {/* Instant Efficiency Preview */}
          <div className="flex items-center justify-between rounded-lg border border-border-subtle bg-canvas px-3.5 py-2.5 text-xs tabular-nums">
            <span className="text-ink-secondary">Calculated Energy Efficiency</span>
            <span className="font-mono font-semibold text-brand-primary">
              {effectiveEfficiency.toFixed(1)} Wh/km ({(effectiveEfficiency / 10).toFixed(1)} kWh/100km)
            </span>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-border-subtle pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-border-subtle px-4 py-2 text-xs font-medium text-ink-secondary hover:bg-canvas hover:text-ink-primary"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-primary px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-700"
            >
              <Plus className="h-3.5 w-3.5" />
              Save &amp; Evaluate
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
