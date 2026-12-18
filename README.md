# VoltCheck — Used EV Battery Health & Real-World Range Estimator

[![Frontend Live](https://img.shields.io/badge/Frontend-Vercel%20Live-0D9488?style=flat-square&logo=vercel)](https://volt-check-gilt.vercel.app)
[![Backend API](https://img.shields.io/badge/Backend%20API-FastAPI%20Live-0F172A?style=flat-square&logo=fastapi)](https://volt-check-91cr.vercel.app/docs)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-3776AB?style=flat-square&logo=python&logoColor=white)](./backend/pyproject.toml)
[![Next.js 15](https://img.shields.io/badge/Next.js-15%20App%20Router-000000?style=flat-square&logo=nextdotjs)](./frontend/package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-64748B?style=flat-square)](./LICENSE)

An engineering-grade diagnostic, telemetry, and fair-value decision platform for used electric vehicles. VoltCheck replaces misleading dashboard range readouts with physics-informed **State-of-Health (SoH %)** predictions, **Conformalized Quantile Regression (80% CQR)** uncertainty intervals, **SHAP / tree-path attribution**, **5-year habit-adjusted degradation forecasts**, **elevation-aware trip feasibility checks**, **1 Hz OBD-II / CAN-Bus telemetry**, and shareable **Digital Battery Passports**.

- **Live Web App**: https://volt-check-gilt.vercel.app
- **Live Backend API & OpenAPI Docs**: https://volt-check-91cr.vercel.app/docs ([Health Check](https://volt-check-91cr.vercel.app/health))

---

## Table of Contents

1. [Problem Statement](#problem-statement-why-dashboard-guess-o-meters-mislead-buyers)
2. [Core Capabilities](#core-capabilities)
3. [System Architecture Diagrams](#system-architecture-diagrams)
4. [Electrochemical Modeling & Valuation Engine](#electrochemical-modeling--valuation-engine)
5. [Cross-Validation & Uncertainty Calibration](#cross-validation--uncertainty-calibration)
6. [Pre-Configured Reference EV Fleet](#pre-configured-reference-ev-fleet)
7. [REST & Streaming API Reference](#rest--streaming-api-reference)
8. [Repository Structure](#repository-structure)
9. [Local Setup & Testing](#local-setup--testing)
10. [Deployment Topology (Vercel & Render)](#deployment-topology-vercel--render)
11. [3-Minute Live Demo Script](#3-minute-live-demo-script)

---

## Problem Statement: Why Dashboard "Guess-O-Meters" Mislead Buyers

A used EV's instrument cluster range readout—commonly called the **Guess-O-Meter (GOM)**—projects remaining distance from recent trip consumption and current weather rather than true cell capacity. On a dealer lot, resetting trip computers and slow-charging to 100% in mild weather can still show an optimistic `320+ km` estimate even when the high-voltage pack has suffered `15–22%` irreversible capacity fade, elevated internal resistance ($I^2R$ sag under highway load), or lithium plating from chronic DC fast charging.

**VoltCheck** closes that information gap by transforming vehicle history, chemistry (`LFP` / `NMC` / `NCA`), climate exposure, and optional OBD-II logs into:
- Calibrated battery **SoH %** with an **80% prediction interval**
- Real-world range across **City, Highway, Combined, and Extreme Weather** duty cycles
- Transparent per-feature drivers explaining *why* the pack degraded
- An actionable **`Buy` / `Negotiate` / `Walk Away`** verdict with fair-value discount math tied to lost usable kWh and remaining OEM warranty coverage (`8 yrs / 160,000 km`).

---

## Core Capabilities

| Capability | Details |
| --- | --- |
| **ML SoH + Uncertainty Engine** | 450-tree `LGBMRegressor` point predictor + twin 400-tree quantile models (`alpha = 0.1, 0.9`) with Conformalized Quantile Regression (`CQR`) calibration and top-5 SHAP / tree-path explanations. |
| **Zero-Pickle Serverless + Offline Edge** | Dual runtime: exports `soh_portable_model.json.gz` (`381.8 KB` gzipped JSON trees, `< 15 ms` backend inference with zero C++/pickle runtime dependencies) **and** a 64-tree TypeScript surrogate (`edgeFallbackModel.ts`, `< 2 ms` offline client fallback). |
| **My Garage Custom EV Builder** | Add custom EVs (`LFP`, `NMC`, `NCA`), nominal kWh, rated range, auto-computed `Wh/km`, and replacement cost, persisted via `localStorage` (`voltcheck_custom_vehicles_v1`). |
| **Live City Weather & HVAC Sync** | Keyless Open-Meteo Geocoding + Weather lookup maps real ambient temperature and humidity to `temperate`, `cold`, `hot_humid`, or `hot_arid` thermal zones and HVAC penalties. |
| **1 Hz Live BMS Telemetry & CSV Parser** | `EventSource` SSE stream simulating UDS/OBD-II pack voltage, C-rate, cell imbalance ($\Delta\text{mV}$), internal resistance ($\text{m}\Omega$), and max cell temp, plus drag-and-drop **ELM327 / Car Scanner CSV** log ingestion. |
| **Route & Elevation Feasibility** | Point-to-point trip check using Open-Meteo Geocoding, OSRM driving polylines, and 20-point Open-Meteo Elevation sampling to model gravitational climb ($m \cdot g \cdot \Delta h$), regen recovery, HVAC load, and passenger weight. |
| **Digital Battery Passport & Compare** | Pin up to 3 listings side-by-side (`CompareModalDrawer`), benchmark against `0–250,000 km` fleet percentiles (`p10–p90`), and generate printable QR-coded `?passport=...` certificates. |

---

## System Architecture Diagrams

### 1. Full-Stack Platform Architecture

```mermaid
flowchart TB
    subgraph Client["Frontend — Next.js 15 App Router / React 19 / Tailwind CSS v4"]
        UI["Inspection Workspace\n(VehicleSelector · ControlRail · Scenario Presets)"]
        Charts["Diagnostic Canvas (Recharts)\nVerdictHero · RangeGrid · 5Yr Trajectory · SHAP Bars"]
        Modules["Extended Modules\nMy Garage · RoutePlanner · LiveTelemetryView · Compare · Passport"]
        Edge["Offline Edge Surrogate\n(edgeFallbackModel.ts · 64 Trees · <2ms)"]
    end

    subgraph External["Free Keyless Geo & Weather APIs"]
        Meteo["Open-Meteo\nGeocoding · Weather · Elevation"]
        OSRM["OSRM Public Router\nDriving Distance & Geometry"]
    end

    subgraph Backend["Backend — FastAPI (Vercel Serverless / Render Uvicorn)"]
        Routes["API v1 & Middleware\nCORS · Request ID · Process Time · 422/500 Handlers"]
        Services["Domain Services\nvaluation.py · weather.py · route_check.py · telemetry.py"]
        Predict["BatteryHealthPredictor (predictor.py)\nJoblib LightGBM+SHAP OR Portable JSON Trees (<15ms)"]
    end

    subgraph Offline["Offline Training Pipeline (train.py)"]
        Gen["dataset_builder.py\nNASA PCoE CSV Calibrator + 15k Physics Fleet"]
        Train["5-Fold CV LightGBM + CQR + TreeSHAP"]
        Art["Artifacts\nsoh_model.joblib · soh_portable_model.json.gz\ncohort_percentiles.json · metrics.json"]
    end

    UI --> Charts
    UI --> Modules
    UI -- "150ms debounced HTTP / Fallback" --> Routes
    UI -. "Offline / Cold-start fallback" .-> Edge
    Modules -- "SSE 1Hz / CSV upload" --> Routes
    Routes --> Services
    Services --> Predict
    Services -- "Async httpx" --> Meteo
    Services -- "Async httpx" --> OSRM
    Gen --> Train --> Art
    Art -- "Preloaded in lifespan" --> Predict
    Art -- "Generates TS surrogate" --> Edge
```

### 2. ML Training & Dual-Runtime Inference Pipeline

```mermaid
flowchart LR
    CSV["Optional NASA PCoE\nCycle CSV (/backend/data)"] --> Builder["dataset_builder.py\nArrhenius + Cycle + Stress Model\n(n = 15,000 samples)"]
    Builder --> CV["5-Fold Cross-Validation\n(MAE 0.742 · RMSE 0.9435 · R² 0.9691)"]
    CV --> CQR["Conformalized Quantile Calibration\n(alpha 0.1 / 0.9 + 0.2236% margin -> 80.0% PI)"]
    CV --> Full["Full Production Fit\nPoint (450 trees) + Quantile (400 trees x2) + TreeSHAP"]

    Full --> Joblib["soh_model.joblib\n(Local Python w/ LightGBM + SHAP)"]
    Full --> Portable["soh_portable_model.json.gz\n(381.8 KB · Zero-Pickle Serverless)"]
    Full --> Cohort["cohort_percentiles.json\n(LFP vs NMC p10-p90 curves)"]
    Full --> TS["edgeFallbackModel.ts\n(64-Tree Client Surrogate)"]
```

### 3. Live Evaluation & Decision Request Sequence

```mermaid
sequenceDiagram
    actor Buyer as Used EV Buyer
    participant Web as Next.js UI
    participant API as FastAPI /api/v1/evaluate
    participant ML as BatteryHealthPredictor
    participant Val as Valuation Engine (valuation.py)

    Buyer->>Web: Adjust sliders / select EV or Custom Spec
    Web->>API: POST EvaluationRequest (debounced 150ms)
    Note over Web,API: Auto-falls back to edgeFallbackModel.ts if offline/timeout
    API->>ML: build_feature_row() + 12-row 5-yr forecast batch
    ML-->>ML: Point SoH + q10/q90 CQR bounds + Top-5 SHAP/Path drivers
    ML->>Val: estimate_real_world_range() + evaluate_buyer_verdict()
    Val-->>API: City/Highway/Combined/Extreme km + Buy/Negotiate/Walk Away
    API-->>Web: EvaluationResponse JSON (X-Process-Time-Ms < 20ms)
    Web-->>Buyer: Update SVG Pack Bar, 5-Yr Chart, SHAP Bars & Fair-Value Delta
```

---

## Electrochemical Modeling & Valuation Engine

### Physics-Informed Aging (`backend/app/ml/dataset_builder.py`)
- **NASA Ames PCoE Calibration**: Automatically scans `/backend/data/*.csv` (`load_nasa_pcoe_calibration`) for cycle-level aging trajectories to empirically scale per-cycle capacity fade and high-temperature acceleration.
- **Calendar Aging**: Models passive SEI growth proportional to $\sqrt{\text{age}}$, modulated by Arrhenius thermal acceleration:
  $$\exp\!\left(\frac{-E_a}{R}\left(\frac{1}{T_K} - \frac{1}{T_{\text{ref}}}\right)\right)$$
  with $E_a = 24{,}500\ \text{J/mol}$ and $T_{\text{ref}} = 298.15\ \text{K}\ (25^\circ\text{C})$.
- **Cycle Throughput Aging**: Derives Equivalent Full Cycles from cumulative mileage and drivetrain efficiency (`odometer_km * Wh/km / nominal_pack_Wh`), weighted by cathode chemistry (`LFP` high-cycle stability vs. `NMC` / `NCA` sensitivity).
- **Non-Linear Stress Multipliers**: Captures lithium plating at `dc_fast_charge_pct > 40%`, cathode oxidation near `100%` daily charge ceilings, and sustained ambient stress (`> 35°C` or `< 5°C`), bounded to `[58.0%, 100.0%]` SoH.

### Real-World Range & Buyer Decision Engine (`backend/app/core/valuation.py`)
- **4-Scenario Duty Cycle Range**:
  - Adjusts drivetrain consumption (`Wh/km`) for regenerative braking efficiency vs. highway aerodynamic drag (`0.88x` city, `0.98x` combined, `1.12x` highway, `1.26x` extreme).
  - Applies ambient HVAC thermal load penalties (`compute_hvac_load_penalty`, up to `45%`) and $I^2R$ internal resistance sag scaling as SoH drops.
- **Buyer Rating Tiers** (benchmarked against standard `8 yr / 160,000 km` OEM battery warranty):
  - **`Buy`**: `SoH >= 88%` and annual fade within fleet norms without severe thermal/DC abuse (`adjusted_fair_value_delta = 0`).
  - **`Negotiate`**: `78% <= SoH < 88%` (or accelerated fade above `78%`), computing a recommended discount proportional to lost usable kWh, per-kWh replacement pack cost, and remaining warranty buffer.
  - **`Walk Away`**: `SoH < 78%`, extreme high-temp DC abuse (`DC > 80%` with `> 38°C` or `< 2°C`), or high-nickel (`NMC`/`NCA`) `DC > 85%` + `>= 98%` daily charge ceiling.

---

## Cross-Validation & Uncertainty Calibration

Verified metrics from [`backend/app/ml/artifacts/metrics.json`](./backend/app/ml/artifacts/metrics.json) (`LightGBM`, 5-fold cross-validation across `15,000` samples):

| Metric / Property | Result |
| --- | --- |
| **5-Fold CV Point MAE** | `0.742` SoH % |
| **5-Fold CV Point RMSE** | `0.9435` SoH % |
| **5-Fold CV $R^2$** | `0.9691` |
| **Raw Quantile Interval (`alpha=0.1, 0.9`)** | `70.88%` empirical coverage |
| **Calibrated CQR Interval (`±0.2236%` margin)** | `80.00%` empirical coverage |
| **Portable Artifact Footprint** | `381.8 KB` (`soh_portable_model.json.gz`) |
| **Single Evaluation Latency** | `< 15 ms` server / `< 2 ms` client edge surrogate |

---

## Pre-Configured Reference EV Fleet

Defined under a unified `VehicleSpecs` schema in [`backend/app/core/presets.py`](./backend/app/core/presets.py) (alongside unlimited user-defined vehicles in **My Garage**):

| Preset ID | Vehicle | Chemistry | Nominal Pack | Rated Range | Efficiency | Est. Replacement Cost |
| --- | --- | --- | --- | --- | --- | --- |
| `tata_nexon_ev_lr` | Tata Nexon EV LR | `LFP` | `40.5 kWh` | `350 km` (WLTP eq.) | `115.7 Wh/km` | `₹7,00,000` (`$8,400`) |
| `mg_zs_ev` | MG ZS EV | `LFP` | `50.3 kWh` | `440 km` (WLTP) | `114.3 Wh/km` | `₹9,50,000` (`$11,400`) |
| `hyundai_ioniq_5` | Hyundai Ioniq 5 RWD | `NMC` | `72.6 kWh` | `481 km` (WLTP) | `150.9 Wh/km` | `₹16,50,000` (`$19,800`) |
| `tesla_model_3_rwd` | Tesla Model 3 RWD | `LFP` | `60.0 kWh` | `438 km` (EPA) | `137.0 Wh/km` | `₹12,50,000` (`$15,000`) |
| `mahindra_xuv400_el` | Mahindra XUV400 EL | `NMC` | `39.4 kWh` | `345 km` (WLTP eq.) | `114.2 Wh/km` | `₹6,80,000` (`$8,150`) |

---

## REST & Streaming API Reference

All endpoints attach `X-Request-ID` and `X-Process-Time-Ms` response headers with standardized `422` and `500` JSON error payloads.

| Method & Path | Purpose |
| --- | --- |
| `GET /health` | API readiness, environment, model version, and loaded artifact (`soh_model.joblib` or `soh_portable_model.json.gz`). |
| `GET /api/v1/presets` | Returns all 5 reference EVs using the unified `VehicleSpecs` contract (`/api/v1/vehicles` alias included). |
| `POST /api/v1/evaluate` | Evaluates an `EvaluationRequest` (`VehicleSpecs` + usage + climate + price) -> SoH, 80% CI, 4-mode range, 5-yr trajectory, Top-5 SHAP drivers, verdict. |
| `POST /api/v1/compare` | Side-by-side comparison of up to 3 EV listings ranked by buyer verdict and effective price per usable kWh. |
| `GET /api/v1/benchmarks` | Peer cohort SoH percentile curves (`p10`, `p25`, `p50`, `p75`, `p90`) for `LFP` & `NMC` (`0–250,000 km`, `10k` brackets). |
| `GET /api/v1/weather?city=...` | Live city weather via Open-Meteo with auto-mapped `climate_zone` and HVAC range penalty % (offline fallback built-in). |
| `POST /api/v1/route-check` | Origin -> destination energy feasibility via Open-Meteo Geocoding + OSRM driving route + 20-point Open-Meteo Elevation climb/regen physics. |
| `GET /api/v1/telemetry/stream` | `text/event-stream` (1 Hz SSE) emitting simulated BMS / UDS packets (`pack_voltage_v`, `c_rate`, `cell_voltage_delta_mv`, `internal_resistance_mohm`, etc.). |
| `POST /api/v1/telemetry/parse-csv` | Multipart CSV upload parser for Car Scanner / ELM327 logs extracting session impedance, thermal profile, and a pre-filled `EvaluationRequest`. |

---

## Repository Structure

```text
.
├── backend/
│   ├── app/
│   │   ├── api/v1/
│   │   │   ├── route_check.py          # OSRM + Open-Meteo Elevation feasibility API
│   │   │   ├── routes.py               # /health, /presets, /benchmarks, /evaluate, /compare
│   │   │   ├── telemetry.py            # 1Hz SSE BMS stream & ELM327 CSV parser
│   │   │   └── weather.py              # Open-Meteo city lookup & climate zone mapper
│   │   ├── core/
│   │   │   ├── config.py               # Pydantic Settings (CORS_ORIGINS, APP_ENV, model path)
│   │   │   ├── logging_config.py       # Structured JSON formatter
│   │   │   ├── presets.py              # Reference EV catalog (VehicleSpecs)
│   │   │   └── valuation.py            # Range model + Buy/Negotiate/Walk Away engine
│   │   ├── ml/
│   │   │   ├── artifacts/              # soh_model.joblib, soh_portable_model.json.gz, metrics.json, cohort_percentiles.json
│   │   │   ├── dataset_builder.py      # NASA PCoE CSV loader + 15k physics fleet generator
│   │   │   ├── predictor.py            # Dual joblib + zero-pickle portable booster inference
│   │   │   └── train.py                # 5-fold CV trainer + CQR calibration + TS edge export
│   │   ├── schemas/battery.py          # Strict Pydantic v2 contracts
│   │   └── main.py                     # FastAPI entry point, lifespan preload, CORS & logging
│   ├── data/                           # Optional NASA Ames PCoE cycle-aging CSV directory
│   ├── tests/
│   │   ├── test_api.py                 # API, latency (<100ms), SSE, weather, CSV & validation tests
│   │   └── test_ml_pipeline.py         # Dataset, NASA calibration, portable/joblib & valuation tests
│   ├── pyproject.toml                  # Lean Vercel runtime deps + [train,dev] optional extras
│   ├── requirements.txt                # Full training + serving requirements (Render / local)
│   ├── Procfile & start.sh             # Uvicorn startup scripts
│   └── .env.example
├── frontend/
│   ├── app/
│   │   ├── globals.css                 # Tailwind CSS v4 @import + @theme tokens + @media print
│   │   ├── layout.tsx                  # Typography & document shell
│   │   └── page.tsx                    # Split-pane diagnostic workspace + mobile switcher
│   └── src/
│       ├── components/
│       │   ├── AddVehicleModal.tsx     # Custom EV builder modal
│       │   ├── BatteryPassportModal.tsx# Printable QR-coded ?passport=... certificate
│       │   ├── CompareModalDrawer.tsx  # Side-by-side 3-vehicle comparison drawer
│       │   ├── DegradationTrajectoryChart.tsx # 5-yr current vs optimal habit Recharts area chart
│       │   ├── InspectionControlRail.tsx      # Debounced sliders, climate grid, asking price
│       │   ├── LiveTelemetryView.tsx   # Live 1Hz SSE CAN-bus view + CSV dropzone
│       │   ├── LiveWeatherSync.tsx     # City weather sync bar
│       │   ├── RealWorldRangeGrid.tsx  # 4-mode range retention vs sticker bars
│       │   ├── RoutePlannerCard.tsx    # Trip elevation profile & arrival SoC feasibility card
│       │   ├── ShapExplainabilityCard.tsx     # Diverging SHAP/path factor breakdown
│       │   ├── VehicleSelector.tsx     # Preset + Garage pill bar
│       │   └── VerdictHeroCard.tsx     # 20-segment SVG battery cell bar + verdict banner
│       ├── hooks/useVehicleGarage.ts   # Preset + localStorage garage state
│       ├── lib/
│       │   ├── api.ts                  # Typed client, cold-start detector, offline fallback
│       │   └── edgeFallbackModel.ts    # Auto-generated 64-tree client ML surrogate (<2ms)
│       └── types/battery.ts            # Mirrored TypeScript contracts
├── DEMO_SCRIPT.md                      # Judge-ready 3-minute live demo walkthrough
├── render.yaml                         # Render free-tier web service blueprint
└── LICENSE                             # MIT License
```

---

## Local Setup & Testing

### 1. Backend (`/backend`)

```bash
# 1. Create virtualenv and install full training + runtime dependencies
cd backend && python -m venv .venv && .\.venv\Scripts\pip.exe install -r requirements.txt

# 2. Train models (generates .joblib, .json.gz portable bundle, metrics, benchmarks & TS edge model) and start API
.\.venv\Scripts\python.exe -m app.ml.train && .\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
```
*(On macOS/Linux, replace `.\.venv\Scripts\` with `.venv/bin/`.)*

Run the backend test suite (`25` unit + integration tests):
```bash
cd backend && .\.venv\Scripts\python.exe -m pytest -v
```

### 2. Frontend (`/frontend`)

```bash
# 1. Install packages
cd frontend && npm install

# 2. Start Next.js dev server (defaults to NEXT_PUBLIC_API_URL=http://localhost:8000)
npm run dev
```

Verify frontend TypeScript, ESLint, and production build:
```bash
cd frontend && npm run typecheck && npm run lint && npm run build
```

### Environment Variables
- **Backend** ([`backend/.env.example`](./backend/.env.example)):
  - `APP_ENV`: `development` or `production`
  - `CORS_ORIGINS`: Comma-separated allowed origins (e.g., `http://localhost:3000,https://volt-check-gilt.vercel.app`)
  - `MODEL_ARTIFACT_PATH`: Defaults to `app/ml/artifacts/soh_model.joblib` (auto-falls back to `soh_portable_model.json.gz` when pickled C++ libraries are omitted)
- **Frontend** ([`frontend/.env.example`](./frontend/.env.example)):
  - `NEXT_PUBLIC_API_URL`: FastAPI base URL (defaults to `http://localhost:8000`; set to `https://volt-check-91cr.vercel.app` in Vercel production)

---

## Deployment Topology (Vercel & Render)

- **Vercel Backend (`volt-check-91cr`)**: Deployed with root directory `backend/`. Vercel's Python builder installs the lean web + `numpy` dependency set from [`backend/pyproject.toml`](./backend/pyproject.toml), while `BatteryHealthPredictor` executes identical LightGBM trees directly from the `381.8 KB` [`soh_portable_model.json.gz`](./backend/app/ml/artifacts/soh_portable_model.json.gz) archive in `< 15 ms` with zero cross-Python pickle errors or native OpenMP binary dependencies.
- **Vercel Frontend (`volt-check`)**: Deployed with root directory `frontend/` and `NEXT_PUBLIC_API_URL=https://volt-check-91cr.vercel.app`.
- **Render Alternative**: One-click deployment blueprint included in [`render.yaml`](./render.yaml) (`buildCommand` installs `backend/requirements.txt` and runs `train.py`; `startCommand` launches `uvicorn`). The frontend includes automatic cold-start detection (`> 2.5s` banner) and transparent `< 2 ms` offline fallback inference via `edgeFallbackModel.ts`.

---

## 3-Minute Live Demo Script

See [`DEMO_SCRIPT.md`](./DEMO_SCRIPT.md) for the complete judge-ready walkthrough covering:
1. **0:00–0:45** — Gentle Home Charge baseline (`Tata Nexon EV LR`, healthy SoH, `Buy` verdict).
2. **0:45–1:45** — Live thermal + DC fast-charging stress test (`85%` DC + `Hot & Arid`), watching SHAP drivers and the verdict flip to `Negotiate` with fair-value adjustment.
3. **1:45–2:30** — 5-year charging habit fork (`80%` daily SoC cap recovery) & `CompareModalDrawer` side-by-side `LFP` vs. `NMC` pack economics.
4. **2:30–3:00** — Technical architecture Q&A: Conformalized Quantile Regression (`80.00%` coverage), portable `381.8 KB` JSON tree runtime, and sub-20ms API latency.

---

## Example Evaluation Request

```bash
curl -X POST https://volt-check-91cr.vercel.app/api/v1/evaluate \
  -H "Content-Type: application/json" \
  -d '{
    "vehicle_specs": {
      "name": "Tata Nexon EV LR (40.5 kWh)",
      "chemistry": "LFP",
      "nominal_kwh": 40.5,
      "rated_range_km": 350.0,
      "efficiency_wh_per_km": 115.71,
      "pack_replacement_cost": 700000.0
    },
    "vehicle_age_years": 4.0,
    "odometer_km": 42000,
    "dc_fast_charge_pct": 15.0,
    "avg_charge_limit_pct": 85.0,
    "climate_zone": "temperate",
    "avg_ambient_temp_c": 21.0,
    "asking_price": 1100000.0
  }'
```

---

## License

Released under the [MIT License](./LICENSE).
