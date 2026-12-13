"use client";

import { BatteryCharging, Check, Plus, Trash2 } from "lucide-react";
import type { GarageVehicle } from "@/hooks/useVehicleGarage";

interface VehicleSelectorProps {
  vehicles: GarageVehicle[];
  selectedId: string;
  onSelectVehicle: (vehicle: GarageVehicle) => void;
  onDeleteCustomVehicle: (id: string) => void;
  onOpenAddModal: () => void;
}

export function VehicleSelector({
  vehicles,
  selectedId,
  onSelectVehicle,
  onDeleteCustomVehicle,
  onOpenAddModal,
}: VehicleSelectorProps) {
  const activeVehicle = vehicles.find((v) => v.id === selectedId) ?? vehicles[0];

  return (
    <section className="ev-card rounded-xl p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            My Garage &amp; Presets
          </h2>
          <p className="text-xs text-ink-secondary">
            Select reference EV or add your own
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenAddModal}
          className="inline-flex items-center gap-1 rounded-lg border border-brand-primary/40 bg-brand-primary-soft px-2.5 py-1 text-[11px] font-semibold text-brand-primary transition-colors hover:bg-brand-primary hover:text-white"
        >
          <Plus className="h-3 w-3" />
          Add Custom Vehicle
        </button>
      </div>

      {/* Horizontal scrollable pill selector */}
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2">
        {vehicles.map((vehicle) => {
          const isActive = vehicle.id === selectedId;
          return (
            <div
              key={vehicle.id}
              className={`group relative flex min-w-[172px] shrink-0 flex-col justify-between rounded-lg border px-3 py-2.5 text-left transition-all ${
                isActive
                  ? "border-brand-primary bg-brand-primary-soft/70 ring-1 ring-brand-primary/20"
                  : "border-border-subtle bg-canvas hover:border-border-strong hover:bg-surface"
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectVehicle(vehicle)}
                className="flex flex-1 flex-col justify-between text-left"
              >
                <div className="flex w-full items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[11px] font-medium text-ink-muted">
                      {vehicle.isCustom ? "Custom Garage" : vehicle.make}
                    </p>
                    <p className="truncate text-xs font-semibold text-ink-primary">
                      {vehicle.isCustom
                        ? vehicle.name
                        : `${vehicle.model ?? ""} ${vehicle.variant?.split(" ")[0] ?? ""}`}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                      vehicle.chemistry === "LFP"
                        ? "bg-teal-100/80 text-teal-800"
                        : vehicle.chemistry === "NCA"
                          ? "bg-violet-100/80 text-violet-800"
                          : "bg-sky-100/80 text-sky-800"
                    }`}
                  >
                    {vehicle.chemistry}
                  </span>
                </div>

                <div className="mt-2.5 flex w-full items-center justify-between border-t border-border-subtle/80 pt-2 font-mono text-[11px] tabular-nums">
                  <span className="font-medium text-ink-primary">
                    {vehicle.nominal_kwh.toFixed(1)} kWh
                  </span>
                  <span className="text-ink-muted">{vehicle.rated_range_km} km</span>
                </div>
              </button>

              {vehicle.isCustom && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteCustomVehicle(vehicle.id);
                  }}
                  aria-label={`Delete ${vehicle.name}`}
                  title="Remove custom vehicle"
                  className="absolute right-1.5 bottom-1.5 hidden rounded p-0.5 text-ink-muted hover:bg-surface hover:text-verdict-walk group-hover:block"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              )}

              {isActive && (
                <span className="absolute -top-1.5 -right-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-brand-primary text-white shadow-xs">
                  <Check className="h-2.5 w-2.5" />
                </span>
              )}
            </div>
          );
        })}
      </div>

      {/* Selected spec summary */}
      {activeVehicle && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-[11px] tabular-nums">
          <span className="inline-flex min-w-0 items-center gap-1.5 truncate font-medium text-ink-primary">
            <BatteryCharging className="h-3.5 w-3.5 shrink-0 text-brand-primary" />
            <span className="truncate">{activeVehicle.name}</span>
          </span>
          <span className="shrink-0 font-mono text-ink-secondary">
            {activeVehicle.efficiency_wh_per_km?.toFixed(0) ??
              Math.round((activeVehicle.nominal_kwh * 1000) / activeVehicle.rated_range_km)}{" "}
            Wh/km
          </span>
        </div>
      )}
    </section>
  );
}
