"use client";

import { useState } from "react";
import { Loader2, MapPin } from "lucide-react";
import { fetchCityWeather } from "@/lib/api";
import type { ClimateZone, WeatherLookupResponse } from "@/types/battery";

interface LiveWeatherSyncProps {
  onApplyWeather: (weather: WeatherLookupResponse) => void;
}

const ZONE_LABELS: Record<ClimateZone, string> = {
  temperate: "Temperate",
  hot_humid: "Hot & Humid",
  hot_arid: "Hot & Arid",
  cold: "Cold",
};

export function LiveWeatherSync({ onApplyWeather }: LiveWeatherSyncProps) {
  const [cityQuery, setCityQuery] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastSynced, setLastSynced] = useState<WeatherLookupResponse | null>(null);

  const handleSync = async () => {
    const trimmed = cityQuery.trim();
    if (!trimmed) return;

    setIsLoading(true);
    setErrorMsg(null);
    try {
      const weather = await fetchCityWeather(trimmed);
      setLastSynced(weather);
      onApplyWeather(weather);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Weather lookup failed");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="space-y-2 rounded-lg border border-border-subtle bg-canvas p-2.5">
      <div className="flex items-center gap-1.5">
        <input
          type="text"
          value={cityQuery}
          onChange={(e) => setCityQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void handleSync();
            }
          }}
          placeholder="Sync Live Weather: Kolkata, Delhi, Oslo..."
          aria-label="Sync Live Weather City"
          className="min-w-0 flex-1 rounded-md border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-ink-primary outline-none focus:border-brand-primary"
        />
        <button
          type="button"
          disabled={isLoading || !cityQuery.trim()}
          onClick={() => void handleSync()}
          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-brand-primary bg-brand-primary px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isLoading ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <MapPin className="h-3 w-3" />
          )}
          Locate / Sync
        </button>
      </div>

      {lastSynced && (
        <div className="flex flex-wrap items-center justify-between gap-1 rounded-md border border-teal-200 bg-brand-primary-soft px-2.5 py-1 font-mono text-[11px] text-brand-primary tabular-nums">
          <span>
            {lastSynced.city} · {lastSynced.temperature_c.toFixed(1)}°C ·{" "}
            {ZONE_LABELS[lastSynced.climate_zone]} · -
            {lastSynced.estimated_hvac_range_penalty_pct.toFixed(0)}% HVAC load
          </span>
          {lastSynced.source === "fallback" && (
            <span className="text-[10px] text-verdict-negotiate">(offline fallback)</span>
          )}
        </div>
      )}

      {errorMsg && (
        <p className="text-[11px] font-medium text-verdict-walk">{errorMsg}</p>
      )}
    </div>
  );
}
