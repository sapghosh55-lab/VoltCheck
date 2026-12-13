"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { FALLBACK_PRESETS, fetchPresets, toVehicleSpecs } from "@/lib/api";
import type { RangeStandard, VehicleSpecs } from "@/types/battery";

const GARAGE_STORAGE_KEY = "voltcheck_custom_vehicles_v1";

export interface GarageVehicle extends VehicleSpecs {
  id: string;
  isCustom: boolean;
  make?: string;
  model?: string;
  variant?: string;
  range_standard?: RangeStandard;
}

export function useVehicleGarage() {
  const [presets, setPresets] = useState<GarageVehicle[]>(() =>
    FALLBACK_PRESETS.map((p) => ({
      ...toVehicleSpecs(p),
      id: p.vehicle_id,
      isCustom: false,
      make: p.make,
      model: p.model,
      variant: p.variant,
      range_standard: p.range_standard,
    }))
  );

  const [customVehicles, setCustomVehicles] = useState<GarageVehicle[]>([]);
  const [selectedId, setSelectedId] = useState<string>(FALLBACK_PRESETS[0].vehicle_id);

  // Sync built-in presets from /api/v1/presets and load saved custom vehicles from localStorage
  useEffect(() => {
    const controller = new AbortController();
    fetchPresets(controller.signal)
      .then((apiPresets) => {
        if (apiPresets.length > 0) {
          setPresets(
            apiPresets.map((p) => ({
              ...toVehicleSpecs(p),
              id: p.vehicle_id,
              isCustom: false,
              make: p.make,
              model: p.model,
              variant: p.variant,
              range_standard: p.range_standard,
            }))
          );
        }
      })
      .catch(() => {
        // Keep fallback presets
      });

    try {
      const raw = window.localStorage.getItem(GARAGE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          const valid = parsed.filter(
            (item): item is GarageVehicle =>
              typeof item === "object" &&
              item !== null &&
              typeof (item as GarageVehicle).id === "string" &&
              typeof (item as GarageVehicle).name === "string" &&
              typeof (item as GarageVehicle).nominal_kwh === "number" &&
              typeof (item as GarageVehicle).rated_range_km === "number"
          );
          setCustomVehicles(valid.map((v) => ({ ...v, isCustom: true })));
        }
      }
    } catch {
      // Ignore malformed localStorage
    }

    return () => controller.abort();
  }, []);

  const persistCustomVehicles = useCallback((next: GarageVehicle[]) => {
    setCustomVehicles(next);
    try {
      window.localStorage.setItem(GARAGE_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const vehicles = useMemo(
    () => [...customVehicles, ...presets],
    [customVehicles, presets]
  );

  const selectedVehicle = useMemo(
    () => vehicles.find((v) => v.id === selectedId) ?? vehicles[0],
    [vehicles, selectedId]
  );

  const selectVehicle = useCallback((id: string) => {
    setSelectedId(id);
  }, []);

  const addVehicle = useCallback(
    (specs: VehicleSpecs): GarageVehicle => {
      const created: GarageVehicle = {
        ...toVehicleSpecs(specs),
        id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        isCustom: true,
        range_standard: "WLTP",
      };
      persistCustomVehicles([created, ...customVehicles]);
      setSelectedId(created.id);
      return created;
    },
    [customVehicles, persistCustomVehicles]
  );

  const deleteVehicle = useCallback(
    (id: string) => {
      const next = customVehicles.filter((v) => v.id !== id);
      persistCustomVehicles(next);
      if (selectedId === id) {
        const fallback = next[0] ?? presets[0];
        if (fallback) {
          setSelectedId(fallback.id);
        }
      }
    },
    [customVehicles, persistCustomVehicles, presets, selectedId]
  );

  return {
    vehicles,
    presets,
    customVehicles,
    selectedVehicle,
    selectedId,
    selectVehicle,
    addVehicle,
    deleteVehicle,
  };
}
