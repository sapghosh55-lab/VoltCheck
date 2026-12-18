# VoltCheck

**Used EV Battery Health & Real-World Range Estimator**

VoltCheck is an engineering-focused platform for evaluating the battery health of a used electric vehicle before purchase. It combines a physics-informed battery-aging dataset, a LightGBM State-of-Health (SoH) model, conformal uncertainty intervals, SHAP feature attribution, real-world range estimates, and a used-EV buyer decision engine.

The project replaces a dashboard's "Guess-O-Meter" with a more explainable estimate based on vehicle age, mileage, charging behavior, battery chemistry, climate, and pack specifications.

> VoltCheck is a decision-support tool, not a certified battery diagnostic. Results should be used alongside a physical inspection, BMS report, warranty review, and professional EV assessment.

[Live demo script](./DEMO_SCRIPT.md) · [Backend API](./backend) · [Frontend](./frontend) · [MIT License](./LICENSE)

## Why VoltCheck?

A used EV can look healthy while already experiencing meaningful capacity or thermal degradation. A typical dashboard range estimate mainly reflects recent driving efficiency and conditions, not a complete battery history.

VoltCheck helps buyers and sellers answer questions such as:

- How much usable battery capacity is likely to remain?
- How confident is the SoH estimate?
- Which charging, climate, or usage factors have the greatest impact?
- How much city, highway, combined, or extreme-weather range should be expected?
- How might the battery age over the next five years?
- Should the vehicle be bought, negotiated, or avoided?
- How do several listings compare by health, range, chemistry, and price?

## Key Features

### Battery Health Prediction

- Predicts battery State of Health as a percentage.
- Uses a LightGBM point model trained on a 15,000-sample physics-informed fleet dataset.
- Produces a calibrated 80% prediction interval using conformalized quantile regression.
- Estimates usable battery capacity in kWh.
- Supports LFP, NMC, and NCA battery chemistries.
- Includes custom vehicle specifications as well as preset vehicle profiles.

### Explainable Results

- Displays the five strongest SHAP feature impacts.
- Explains how factors such as DC fast charging, temperature, mileage, charge limit, age, and chemistry affect SoH.
- Separates model output from the valuation and range calculations.

### Real-World Range

VoltCheck provides four range scenarios:

| Scenario | What it represents |
| --- | --- |
| City | Lower effective consumption with regenerative braking |
| Highway | Higher sustained load and aerodynamic drag |
| Combined | Blended driving estimate |
| Extreme weather | Increased HVAC, thermal management, and high-load losses |

Range estimates account for usable kWh, battery SoH, drivetrain efficiency, climate, ambient temperature, and predicted internal-resistance losses.

### Five-Year Degradation Forecast

The forecast compares:

- **Current habit:** continued usage of the entered DC charging share and daily charge limit.
- **Optimized habit:** at most 20% DC fast charging and an 80% daily charge target.

The chart highlights the projected difference year by year and can help buyers estimate whether the pack will remain above relevant warranty or replacement thresholds.

### Buyer Valuation

VoltCheck assigns one of three ratings:

- **Buy** for healthy packs within normal estimated fleet degradation.
- **Negotiate** when SoH or charging habits justify a fair-value adjustment.
- **Walk Away** for severe degradation, thermal abuse, or high-risk charging patterns.

When an asking price is supplied, the valuation engine estimates a suggested fair-value discount adjustment based on lost usable kWh, pack replacement cost, vehicle age, mileage, and remaining warranty buffer.

### Listing Comparison

Compare up to three used EV listings side by side:

- Predicted SoH and confidence interval.
- Usable kWh.
- Four real-world range modes.
- Buyer rating and estimated risk.
- Fair-value adjustment.
- Vehicle chemistry and nominal pack capacity.

The backend ranks candidates using buyer rating, predicted SoH, and combined real-world range.

### Additional Data Sources

- **Vehicle presets:** built-in profiles for Tata Nexon EV LR, MG ZS EV, Hyundai Ioniq 5, Tesla Model 3 RWD, and Mahindra XUV400 EL.
- **Live weather:** city lookup through Open-Meteo with a fallback profile.
- **BMS telemetry:** CSV upload for OBD-II/Car Scanner-style logs.
- **Live telemetry:** server-sent event stream for demonstration of pack voltage, current, temperature, resistance, and SoH.
- **Route feasibility:** route distance and elevation checks using OSRM/Open-Meteo services, with a local fallback.
- **Peer benchmarks:** mileage-cohort percentile curves for LFP and NMC packs.
- **Offline fallback:** deterministic browser-side estimation when the backend is unavailable or cold-starting.

## System Architecture

```mermaid
flowchart LR
    UI["Next.js 15 + React 19 UI\nTailwind CSS v4 · Recharts"]
    API["FastAPI API\nPydantic v2 · Structured JSON Logs\nRange · Valuation · Route · Weather · Telemetry"]
    ML["LightGBM + SHAP\nPoint model · Quantile interval\nConformal calibration"]
    DATA["Physics-Informed Dataset\n15,000 synthetic fleet samples\nNASA PCoE calibration support"]
    FALLBACK["Browser Edge Estimator"]

    UI -- "POST /api/v1/evaluate\nPOST /api/v1/compare" --> API
    API -- "NumPy feature vector" --> ML
    DATA -- "Cross-validation & training" --> ML
    ML -- "SoH · interval · SHAP" --> API
    API -- "EvaluationResponse" --> UI
    UI -. "Backend unavailable" .-> FALLBACK
```

The frontend is a client-side experience with a server-side API base URL configured through environment variables. FastAPI caches one predictor instance and loads the model artifact once.

If the `.joblib` bundle cannot be loaded, the predictor can fall back to the bundled compressed portable JSON tree representation.

## Technology Stack

### Frontend

- Next.js 15 App Router
- React 19
- TypeScript
- Tailwind CSS 4
- Recharts
- Lucide React
- QR code rendering
- Browser-side physics fallback
- pnpm

### Backend

- Python
- FastAPI
- Pydantic v2
- LightGBM
- SHAP
- NumPy
- pandas
- scikit-learn
- joblib
- Uvicorn
- pytest and httpx

### Data and Deployment

- NASA Ames PCoE cycle-aging calibration where local CSV data is available
- Render Blueprint support for the API
- Vercel configuration for the frontend
- Open-Meteo, OSRM, and elevation providers for optional live route/weather features

## Repository Structure

```text
VoltCheck/
├── backend/
│   ├── app/
│   │   ├── api/v1/       # Evaluation, compare, weather, telemetry, route routes
│   │   ├── core/         # Settings, presets, valuation, logging
│   │   ├── ml/           # Training, dataset generation, inference, artifacts
│   │   └── schemas/      # Pydantic request and response models
│   ├── data/             # Optional local NASA PCoE CSV calibration inputs
│   ├── tests/            # API and ML pipeline tests
│   └── requirements.txt
├── frontend/
│   ├── app/              # Next.js route, layout, and global styles
│   ├── src/components/   # Dashboard and result components
│   ├── src/hooks/        # Browser garage and UI state hooks
│   ├── src/lib/          # API client and edge fallback model
│   └── src/types/        # Shared TypeScript response types
├── DEMO_SCRIPT.md
├── render.yaml
└── LICENSE
```

## Dataset and Model

### Physics-Informed Dataset

The backend can calibrate its synthetic aging dataset using NASA Ames PCoE cycle-aging CSV files placed in `backend/data/`. [`dataset_builder.py`](./backend/app/ml/dataset_builder.py) extracts empirical capacity-fade and high-temperature factors when suitable files are present.

The 15,000-sample fleet model incorporates:

- Calendar aging, scaled by vehicle age.
- Arrhenius-style temperature acceleration.
- Equivalent full cycles derived from odometer mileage and pack energy.
- Chemistry-specific durability for LFP, NMC, and NCA packs.
- DC fast-charging stress.
- High daily charge-limit stress.
- Hot and cold operating conditions.
- Sensor-style noise and bounded 58–100% SoH targets.

### Cross-Validation Metrics

The following metrics are recorded in [`metrics.json`](./backend/app/ml/artifacts/metrics.json):

| Metric / calibration property | Observed value (5-fold CV, n = 15,000) |
| --- | --- |
| Point MAE | 0.7381 percentage points |
| Point RMSE | 0.9368 percentage points |
| R² score | 0.9685 |
| Raw quantile 80% PI coverage | 70.82% |
| Calibrated 80% PI coverage | 80.00% |
| CQR margin | ±0.2231 percentage points |

The raw quantile predictions at α = 0.1 and α = 0.9 are conformalized using out-of-fold conformity scores. The resulting interval is expanded by the calibrated margin and clipped to the valid SoH range.

### Model Features

The predictor uses:

- Vehicle age
- Odometer mileage
- DC fast-charge percentage
- Average daily charge limit
- Average ambient temperature
- Climate severity
- Battery chemistry
- Nominal pack capacity
- Drivetrain efficiency

## API Reference

The FastAPI service exposes interactive documentation at:

- Swagger UI: `http://localhost:8000/docs`
- ReDoc: `http://localhost:8000/redoc`
- OpenAPI JSON: `http://localhost:8000/openapi.json`

### Core endpoints

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Service status and model artifact readiness |
| `GET` | `/api/v1/presets` | Available vehicle presets |
| `POST` | `/api/v1/evaluate` | Evaluate one used EV |
| `POST` | `/api/v1/compare` | Compare one to three listings |
| `GET` | `/api/v1/benchmarks` | LFP/NMC mileage cohort percentiles |
| `GET` | `/api/v1/weather?city=...` | Live or fallback climate lookup |
| `POST` | `/api/v1/telemetry/parse-csv` | Parse a vehicle CSV log |
| `GET` | `/api/v1/telemetry/stream` | Stream simulated/live SSE telemetry frames |
| `POST` | `/api/v1/route-check` | Check route energy and elevation feasibility |

### Evaluate example

```bash
curl -X POST "http://localhost:8000/api/v1/evaluate" \
  -H "Content-Type: application/json" \
  -d '{
    "vehicle_specs": {
      "name": "Tata Nexon EV LR",
      "chemistry": "LFP",
      "nominal_kwh": 40.5,
      "rated_range_km": 350,
      "efficiency_wh_per_km": 115.71,
      "pack_replacement_cost": 700000
    },
    "vehicle_age_years": 4,
    "odometer_km": 42000,
    "dc_fast_charge_pct": 15,
    "avg_charge_limit_pct": 85,
    "climate_zone": "temperate",
    "avg_ambient_temp_c": 21,
    "asking_price": 1100000
  }'
```

If `efficiency_wh_per_km` is omitted, the backend derives it from nominal kWh divided by rated range.

## Local Setup

### Prerequisites

- Python 3.11+
- Node.js 20+
- pnpm
- Git

### 1. Clone the repository

```bash
git clone https://github.com/sapghosh55-lab/VoltCheck.git
cd VoltCheck
```

### 2. Configure the backend

macOS/Linux:

```bash
cd backend
python -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
pip install -r requirements.txt
cp .env.example .env
```

Windows PowerShell:

```powershell
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt
Copy-Item .env.example .env
```

Backend environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `APP_NAME` | VoltCheck API name | Application name |
| `APP_ENV` | `development` | Runtime environment |
| `API_V1_PREFIX` | `/api/v1` | API version prefix |
| `CORS_ORIGINS` | Localhost origins | Comma-separated allowed frontend origins |
| `MODEL_ARTIFACT_PATH` | `app/ml/artifacts/soh_model.joblib` | Serialized model bundle |

Train or retrain the model:

```bash
python -m app.ml.train
```

Start the backend:

```bash
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Verify readiness:

```bash
curl http://localhost:8000/health
```

### 3. Configure the frontend

Open a second terminal:

```bash
cd frontend
pnpm install
cp .env.example .env.local
pnpm run dev
```

Set `NEXT_PUBLIC_API_URL=http://localhost:8000` in `frontend/.env.local` for local development.

Open `http://localhost:3000`.

## Running Tests

Backend tests:

```bash
cd backend
pytest -q
```

The backend suite covers API validation, presets, edge cases, comparison limits, weather fallbacks, CSV telemetry parsing, SSE telemetry, route fallbacks, model metrics, and latency.

Frontend checks:

```bash
cd frontend
pnpm run lint
pnpm run typecheck
pnpm run build
```

## Deployment

### Backend on Render

[`render.yaml`](./render.yaml) provides a Render Blueprint for the API:

- Python 3.11.11 runtime
- `backend/requirements.txt` build dependencies
- Model training during the build
- Uvicorn start command
- `/health` health check
- Configurable CORS origins

Set `CORS_ORIGINS` to the deployed frontend origin. It can contain multiple comma-separated origins.

### Frontend on Vercel

[`frontend/vercel.json`](./frontend/vercel.json) contains frontend deployment configuration.

Set:

```text
NEXT_PUBLIC_API_URL=https://your-backend.example.com
```

For a separate backend, also ensure its `CORS_ORIGINS` setting includes the frontend URL.

### Free-Tier Cold Starts

The frontend waits briefly before showing a cold-start status indicator. It continues to request the backend and can use its deterministic edge fallback if inference cannot complete or the API remains unavailable.

## Demo

For a judge-ready walkthrough, follow [`DEMO_SCRIPT.md`](./DEMO_SCRIPT.md). It includes a three-minute sequence covering:

- Healthy baseline and a Buy verdict.
- DC fast-charge and heat stress tests.
- SHAP explanation.
- Buyer discount calculation.
- Five-year charging-habit comparison.
- Side-by-side vehicle comparison.
- Uncertainty calibration and performance talking points.

## Input Data Notes

### Vehicle profile

- Name and battery chemistry
- Nominal pack capacity
- Rated range
- Drivetrain efficiency
- Estimated pack replacement cost
- Asking price

### Usage profile

- Vehicle age
- Odometer reading
- DC fast-charge share
- Typical daily charge limit
- Climate zone
- Average ambient temperature

### BMS/telemetry CSV

The telemetry parser supports a flexible set of battery-log headers, including:

- Timestamp
- State of charge
- Pack voltage
- Pack current
- Battery temperature
- Odometer

Unrecognized or unavailable columns are handled according to the parser's fallback behavior.

## Limitations

- The primary SoH model is trained on a synthetic, physics-informed dataset and is not a substitute for laboratory testing or manufacturer diagnostics.
- Model performance depends on accurate odometer, charging, temperature, and pack information.
- Pack warranties, degradation thresholds, replacement costs, and buyer valuations vary by market and vehicle.
- Real-world range estimates are simplified and do not represent every route, payload, traffic, battery temperature, or weather condition.
- Live weather, routing, and elevation features require network access and may use fallback data.
- The frontend fallback is intentionally deterministic and may differ from backend model output.
- This project does not access a vehicle's private BMS or service history unless that data is uploaded explicitly.

## Contributing

Contributions are welcome. Before submitting a pull request:

1. Create a focused branch.
2. Keep API changes backward compatible where practical.
3. Add or update Pydantic schemas and TypeScript types together.
4. Add tests for changed model or endpoint behavior.
5. Run backend tests and frontend lint/type/build checks.
6. Document new environment variables or public API routes.

## License

VoltCheck is released under the [MIT License](./LICENSE).
