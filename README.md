# Used EV Battery Health & Real-World Range Estimator

An engineering-grade diagnostic and valuation platform for used electric vehicles. It replaces misleading dashboard range estimates with physics-informed State-of-Health (SoH %) predictions, calibrated 80% uncertainty bands, per-feature SHAP attribution, 5-year degradation trajectories, and automated buyer pricing guidance.

---

## Problem Statement: Why Dashboard "Guess-O-Meters" Mislead Buyers

A used EV's instrument cluster range readout—commonly called the **Guess-O-Meter (GOM)**—estimates remaining range from the last few kilometers of driving efficiency and ambient weather. On a used car lot, a seller can reset trip computers, charge to 100% in mild weather, and present a healthy-looking 320 km readout even when the pack has already lost 18–22% of its true electrochemical capacity or suffered accelerated lithium plating from heavy DC fast charging.

This platform solves that information asymmetry by modeling **latent battery degradation** from vehicle age, odometer energy throughput, DC fast-charging share, daily charge ceiling, cell chemistry (`LFP` vs. `NMC`), and operating climate—turning raw vehicle history into an explainable **Buy / Negotiate / Walk Away** financial decision.

---

## System Architecture

```mermaid
flowchart LR
    UI["Next.js 15 App Router UI\n(Tailwind CSS v4 · Recharts)\n200ms Debounced Sliders + Offline Fallback"]
    API["FastAPI Service (/api/v1)\nPydantic v2 Validation · Structured JSON Logs\nRange & Buyer Decision Engine (valuation.py)"]
    ML["LightGBM + SHAP Engine\nPoint LGBMRegressor + Quantile (α=0.1, 0.9)\nCQR 80% Calibration + shap.TreeExplainer"]
    DATA["Dataset & Calibration\nNASA Ames PCoE CSV Loader\n15,000-Sample Physics Fleet Generator"]

    UI -- "POST /api/v1/evaluate\nPOST /api/v1/compare\nGET /api/v1/presets" --> API
    API -- "NumPy feature vector\n(12-row batched 5-yr forecast)" --> ML
    DATA -- "5-fold CV training\nsoh_model.joblib + metrics.json" --> ML
    ML -- "SoH %, 80% CI, SHAP Top-5" --> API
    API -- "EvaluationResponse (<20ms)" --> UI
```

---

## Dataset Calibration & Cross-Validation Metrics

### Physics-Informed Calibration (`backend/app/ml/dataset_builder.py`)
1. **NASA Ames PCoE Cycle-Aging Calibration**: When cycle-level aging CSVs are placed in `/backend/data/`, `load_nasa_pcoe_calibration` extracts empirical per-100-cycle capacity fade and high-temperature thermal acceleration factors to calibrate the synthetic generator.
2. **Electrochemical Fleet Aging Model (`15,000` samples)**:
   - **Calendar Aging**: $\propto \sqrt{\text{age}}$ scaled by Arrhenius temperature acceleration $\exp\!\left(\frac{-E_a}{R}\left(\frac{1}{T_K}-\frac{1}{T_{\text{ref}}}\right)\right)$.
   - **Cycle Throughput Aging**: Equivalent Full Cycles (`EFC = (odometer_km × Wh/km) / nominal_pack_Wh`) weighted by chemistry durability (`LFP` vs. `NMC`).
   - **High-Stress Multipliers**: Nonlinear penalties for DC fast-charging ratio `> 40%`, daily charge limits approaching `100%` SoC (especially `NMC` cathode oxidation), and sustained extreme temperatures (`> 35°C` or `< 5°C`), bounded to `[58.0%, 100.0%]` SoH with sensor noise.

### 5-Fold Cross-Validation Metrics (`backend/app/ml/artifacts/metrics.json`)

| Metric / Calibration Property | Observed Value (5-Fold CV, `n = 15,000`) |
| --- | --- |
| **Point MAE** | `0.7381` percentage points |
| **Point RMSE** | `0.9368` percentage points |
| **R² Score** | `0.9685` |
| **Raw Quantile 80% PI Coverage** (`α=0.1`, `α=0.9`) | `70.82%` |
| **Calibrated 80% PI Coverage** (Conformalized CQR, `±0.2231%`) | `80.00%` |

---

## Local Setup

### Backend (2 commands)
```bash
cd backend && python -m venv .venv && .\.venv\Scripts\pip.exe install -r requirements.txt
.\.venv\Scripts\python.exe -m app.ml.train && .\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
```
*(On macOS/Linux, replace `.\.venv\Scripts\` with `.venv/bin/`.)*

### Frontend (2 commands)
```bash
cd frontend && pnpm install
pnpm run dev
```
Open `http://localhost:3000`. If deploying separately, set `NEXT_PUBLIC_API_URL` in `/frontend` (see [frontend/.env.example](file:///C:/Users/Saptarshi%20Ghosh/OneDrive/Desktop/Scaffold/frontend/.env.example)) and `CORS_ORIGINS` in `/backend` (see [render.yaml](file:///C:/Users/Saptarshi%20Ghosh/OneDrive/Desktop/Scaffold/render.yaml)).

---

## 3-Minute Live Demo Script

See [DEMO_SCRIPT.md](file:///C:/Users/Saptarshi%20Ghosh/OneDrive/Desktop/Scaffold/DEMO_SCRIPT.md) for the complete judge-ready walkthrough covering:
- **0:00–0:45**: Healthy 4-year-old Tata Nexon EV LR (`95.8%` SoH, `"Buy"` verdict).
- **0:45–1:45**: Stress test at `85%` DC fast charging + `Hot & Arid` climate (`87.56%` SoH, SHAP driver breakdown, `"Negotiate"` verdict with `-₹80,527` fair-value discount).
- **1:45–2:30**: 5-year degradation fork comparing current charging habits vs. an `≤20%` DC / `80%` daily charge cap (plus `LFP` vs. `NMC` pack comparison in the Compare Drawer).
- **2:30–3:00**: Technical Q&A on Conformalized Quantile Regression (`80.00%` calibrated coverage) and sub-20ms FastAPI + LightGBM + SHAP inference latency.
