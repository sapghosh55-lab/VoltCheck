# 3-Minute Live Demo Script — Tier 2: Used EV Battery Health & Real-World Range Estimator

**Audience:** Hackathon Judges (Technical & Product Evaluation)  
**Pre-flight:** Start backend on `:8000` and frontend on `:3000` (with browser at `100%` zoom).

---

## 0:00 – 0:45 | Hook & Healthy Baseline ("Buy" Verdict)

**Action:**
1. Point to the **Vehicle Preset Bar** and click **Tata Nexon EV LR (40.5 kWh, LFP, 350 km WLTP)**.
2. Set the sliders to a gently used home-charged profile:
   - **Vehicle Age:** `4.0` yrs
   - **Odometer:** `42,000` km
   - **DC Fast-Charging Share:** `15%`
   - **Daily Charge Limit:** `85%`
   - **Climate Zone:** `Temperate` (`21°C`)
   - **Asking Price:** `₹11,00,000`

**Narration:**
> "When you inspect a used EV, the dashboard Guess-O-Meter only reflects the last few kilometers of driving—not electrochemical battery wear. Let's inspect a 4-year-old Tata Nexon EV LR charged mostly at home in a temperate climate. Our LightGBM model predicts **95.8% State of Health** (with an 80% calibrated interval of **94.4%–97.0%**), **36.9 kWh** usable capacity, and issues a **Buy** verdict with zero required discount."

---

## 0:45 – 1:45 | Live Stress Test, SHAP Explainability & Price Discount

**Action:**
1. Drag **DC Fast-Charging Share** from `15%` to `85%`.
2. Drag **Daily Charge Limit** to `100%`.
3. Click **Hot & Arid** climate (`~36–38°C`). *(Notice the 200ms debounced live update across all cards and charts.)*

**Narration:**
> "Now watch what happens on the exact same 4-year-old, 42,000 km car if the previous owner ran **85% DC fast charging**, charged to **100%**, and operated in a **Hot & Arid (38°C)** climate. Even though the odometer didn't change by a single kilometer, predicted SoH drops to **87.6%** (`86.5%–89.2%` interval).
>
> Looking at the **SHAP Battery Wear Attribution** chart, the model explains *why*: **Ambient Temperature (`-3.69%`)**, **DC Fast Charge Ratio (`-1.76%`)**, and **Daily Charge Limit (`-1.43%`)** are driving the accelerated fade—partially offset by **LFP chemistry (`+1.53%`)** resilience.
>
> Our valuation engine immediately flips the verdict from **Buy** to **Negotiate**, calculating a concrete **-₹80,527** suggested price discount proportional to lost usable kWh and the remaining 8-year / 160,000 km OEM warranty buffer."

---

## 1:45 – 2:30 | 5-Year Degradation Fork & Side-by-Side Comparison

**Action:**
1. Hover over the **5-Year Projected SoH Trajectory** chart (`Today` through `Yr +5`), highlighting the `70% Warranty Threshold` reference line.
2. Click **Pin to Compare**, then switch preset to **Hyundai Ioniq 5 (72.6 kWh, NMC)** at `3 yrs / 60,000 km / 85% DC / 100% limit / Hot & Arid`, pin it, and open the **Compare Drawer**.

**Narration:**
> "Buyers don't just care about today's SoH—they care about the next five years. This dual-line area chart projects the vehicle's **Current Usage Habit** against an **Optimized Charging Habit** (`≤20%` DC fast charge, `80%` daily cap), keeping the pack safely above the **70% warranty replacement threshold**. And if we pin this LFP Nexon alongside an NMC pack like the Hyundai Ioniq 5 in the **Compare Drawer**, buyers can benchmark SoH %, 4-mode real-world range (`City`, `Highway`, `Combined`, `Extreme Weather`), and **Price per Usable kWh** side by side."

---

## 2:30 – 3:00 | Technical Q&A Talking Points

Keep these crisp facts ready if judges ask about ML rigor or latency:

- **Calibrated 80% Prediction Intervals (Not Uncalibrated Tree Quantiles):**
  > "Raw quantile LightGBM models (`α=0.1` and `α=0.9`) under-covered at `70.82%` on 5-fold CV. We applied **Conformalized Quantile Regression (CQR)** on out-of-fold conformity scores (`±0.2231%` margin) to guarantee **80.00%** empirical coverage (`MAE = 0.74%`, `R² = 0.9685`)."
- **Sub-20ms Real-Time Inference Latency:**
  > "We preload the serialized LightGBM boosters and `shap.TreeExplainer` once during FastAPI `lifespan`, bypass pandas DataFrame overhead with direct NumPy arrays, and batch all 12 points of the 5-year current-vs-optimal forecast into a single `booster_.predict()` call—achieving **~12 ms** server-side inference and **< 20 ms** end-to-end API response time."
- **Production Resilience:**
  > "If the Render free-tier backend spins down, the frontend surfaces a non-blocking cold-start indicator after 2.5 seconds and falls back seamlessly to a deterministic client-side physics estimator so demos never break."
