# Agronomy & Polyhouse Controlled-Environment Agriculture (CEA) Guide

This reference bridges **plant physiology, solution chemistry, polyhouse psychrometrics, and automated fertigation engineering** for HydroFlow deployments across **NFT**, **DWC/RDWC**, **Dutch Buckets (Bato)**, **Drip Fertigation**, **High-Pressure Aeroponics (HPA)**, and **Polyhouse Climate Zones**.

> **Codebase Alignment:** The core psychrometric, electrochemical, dissolved-oxygen, and 7-crop phenology models documented below are implemented in TypeScript in [`iot-frontend/src/lib/agronomy.ts`](../iot-frontend/src/lib/agronomy.ts) (`calculateVpd`, `tdsToEc`, `ecToTds`, `calculateDoSaturation`, `CROP_PROFILES`) and surfaced live across the Dashboard (`/`), Sensors (`/sensors`), and the interactive **Crop & CEA Recipes** (`/recipes`) engine. Automated multi-part peristaltic dosing hardware and VPD pad-and-fan relays represent the next-stage enterprise roadmap ([Enterprise SaaS Blueprint](ENTERPRISE-SAAS-BLUEPRINT.md)).

---

## 1. Polyhouse & Hydroponic Environmental Control Loop

```mermaid
flowchart TD
    START["2s Telemetry Frame (Temp, RH, WaterTemp, pH, EC/TDS, WaterLevel, DO)"]

    START --> VPD_CALC["Compute Leaf-to-Air VPD (kPa) with -1.5C Leaf Offset"]
    VPD_CALC --> VPD_LOW{"VPD < 0.4 kPa?"}
    VPD_LOW -- "Yes (Condensation / Botrytis)" --> ACT_HAF["Engage HAF Fans + Crack Roof Vents + Pulse Exhaust"]
    VPD_LOW -- "No" --> VPD_HIGH{"VPD > 1.6 kPa?"}
    VPD_HIGH -- "Yes (Stomatal Closure / BER)" --> ACT_COOL["Deploy Shade Net + Start Pad-and-Fan / High-Pressure Fogger"]
    VPD_HIGH -- "No" --> CO2_CHK["Optimal Transpiration Window (0.4 - 1.6 kPa): Enable CO2 Enrichment if Vents Closed"]

    START --> ROOT_CHK{"WaterTemp > 22C or DO < 6.0 mg/L?"}
    ROOT_CHK -- "Yes (Pythium Risk)" --> ACT_CHILL["Engage Water Chiller (Target 18-21C) + Boost Air Stones / Venturi"]
    ROOT_CHK -- "No" --> FLOW_CHK{"NFT / Aeroponic Flow or WaterLevel < Min?"}
    FLOW_CHK -- "Low Level / Dry Run" --> FAILSAFE["Interlock: Cut Main Pump + Raise Critical Alert"]
    FLOW_CHK -- "Nominal" --> CHEM_CHK{"pH or EC Out of Stage Band?"}
    CHEM_CHK -- "Yes" --> LOCKOUT["Trigger Mixing Dead-Time Lockout (300s) Between Doses (Tank A, B, pH Down)"]
    CHEM_CHK -- "No" --> HOLD["Hold Fertigation Schedule (P1 / P2 / P3)"]
```

---

## 2. Core CEA Scientific Equations

### 2.1 Leaf-to-Air Vapor Pressure Deficit ($\text{VPD}$, $\text{kPa}$)

Transpiration rate, stomatal conductance ($\text{CO}_2$ assimilation), and xylem calcium transport ($\text{Ca}^{2+}$) are governed by the **Leaf-to-Air VPD** rather than relative humidity alone. Using the **Magnus-Tetens** saturation vapor pressure formulation (implemented in `calculateVpd` in `iot-frontend/src/lib/agronomy.ts` with default canopy offset $\Delta T_{\text{leaf}} = -1.5\,^\circ\text{C}$):

$$\text{SVP}(T) = 0.61078 \cdot \exp\left(\frac{17.27 \cdot T}{T + 237.3}\right) \quad [\text{kPa}]$$

$$T_{\text{leaf}} = T_{\text{air}} + \Delta T_{\text{leaf}} \qquad (\text{default } \Delta T_{\text{leaf}} = -1.5\,^\circ\text{C})$$

$$\text{AVP}_{\text{air}} = \text{SVP}(T_{\text{air}}) \cdot \frac{\text{RH}}{100}$$

$$\text{VPD}_{\text{leaf-air}} = \max\Big(0,\; \text{SVP}(T_{\text{leaf}}) - \text{AVP}_{\text{air}}\Big)$$

| $\text{VPD}_{\text{leaf-air}}$ ($\text{kPa}$) | Physiological Zone | Primary Risk & Polyhouse Action |
|---|---|---|
| **$< 0.40$** | Condensation & Fungal Risk | Near-zero transpiration; $\text{Ca}^{2+}$ deficiency, *Botrytis cinerea*, powdery mildew. Engage HAF fans, open roof vents, heat/dehumidify. |
| **$0.40 - 0.80$** | Propagation & Early Vegetative | Gentle pull ideal for seedlings, unrooted clones, and young NFT leafy greens. |
| **$0.80 - 1.20$** | Peak Vegetative Growth | Maximum stomatal conductance, $\text{CO}_2$ uptake, and xylem calcium flow. |
| **$1.20 - 1.60$** | Generative / High Transpiration | Strong osmotic/transpiration pull for fruiting tomatoes & peppers; increase Dutch Bucket fertigation frequency. |
| **$> 1.60$** | Stomatal Closure & BER Stress | Guard cells close, photosynthesis stalls, Blossom-End Rot (BER) & lettuce tipburn spike. Deploy shade net, pad-and-fan, or fogger. |

---

### 2.2 Electrical Conductivity ($\text{EC}_{25}$) vs. TDS Scales ($500 / 640 / 700$)

Conductivity increases by approximately **$2\%\text{ per }^\circ\text{C}$** above $25\,^\circ\text{C}$. Both `ESP32Firmware.ino` and `HardwareSimulatorService.cs` normalize probe voltage to $25\,^\circ\text{C}$ before computing TDS:

$$V_{\text{comp}} = \frac{V_{\text{meas}}}{1 + 0.02 \cdot (T_{\text{water}} - 25.0)}$$

$$\text{EC}_{25}\;(\text{mS/cm}) = \frac{\text{TDS}_{\text{ppm}}}{\text{Scale Factor}}$$

Because meter manufacturers apply different empirical conversion factors to estimate dissolved solids from $\text{EC}_{25}$, **always verify which scale your meter and recipe use**:

| Scale Standard | Factor ($\text{ppm per } 1.0\text{ mS/cm}$) | Typical Region / Manufacturer | Example ($\text{EC}_{25} = 2.0\text{ mS/cm}$) |
|---|---|---|---|
| **NaCl / Hanna / DFRobot Default** | **`500`** (`TDS_FACTOR = 0.5`) | US / Hanna / **HydroFlow Firmware Default** | `1000 ppm` |
| **Eutech / 442-ish Mid** | `640` | EU / Eutech Instruments | `1280 ppm` |
| **Truncheon / KCl / 442** | `700` | Australia / Bluelab 700 scale | `1400 ppm` |

> **Firmware Note:** `ESP32Firmware.ino` uses `TDS_FACTOR = 0.5` (`500` scale). When comparing against a `700`-scale Bluelab Truncheon, adjust `SystemSettings.CalibrationTdsFactor` or convert via `tdsToEc(tdsPpm, scale)` in `agronomy.ts`.

---

### 2.3 Freshwater Dissolved Oxygen Saturation vs. Water Temperature

Oxygen solubility drops sharply as reservoir water warms, while plant root respiration and microbial oxygen demand **increase** exponentially. `calculateDoSaturation(waterTempC, doMgL)` models freshwater $\text{O}_2$ saturation ($T \in [0, 40]\,^\circ\text{C}$):

$$\text{DO}_{\text{sat}}(T) = 14.62 - 0.3898\,T + 0.006969\,T^2 - 0.00005897\,T^3 \quad [\text{mg/L}]$$

| Water Temp ($^\circ\text{C}$) | $\text{DO}_{\text{sat}}$ ($\text{mg/L}$) | Root Health & *Pythium* Risk |
|---|---|---|
| **$18\,^\circ\text{C}$** | `9.45 mg/L` | **Low Risk** — Crisp white roots, high aerobic respiration |
| **$20\,^\circ\text{C}$** | `9.09 mg/L` | **Optimal Target** — Standard chiller setpoint (`18–21°C`) |
| **$22\,^\circ\text{C}$** | `8.74 mg/L` | **Elevated Watch** — Maintain `DO > 6.0 mg/L`; watch for biofilm |
| **$25\,^\circ\text{C}$** | `8.26 mg/L` | **High *Pythium* Risk** — Engage chiller; boost air stones / Venturi |
| **$28\,^\circ\text{C}$** | `7.82 mg/L` | **Critical Pathogen Zone** — Rapid root browning & hypoxia (`DO < 4.5 mg/L` triggers critical risk) |

---

## 3. System-Specific Engineering & Fertigation Playbooks

### 3.1 NFT (Nutrient Film Technique)
- **Channel Geometry & Slope:** `1:30` to `1:40` (`2.5%–3.3%`) continuous fall; flat-bottom gullies (`100 × 50 mm` for lettuce/herbs) prevent pooling and root damming.
- **Flow Rate:** `1.0 L/min` for seedlings; **`1.5–2.0 L/min`** per gully for mature leafy greens. Excessive flow (`> 3 L/min`) deepens the film and starves upper root hairs of atmospheric $\text{O}_2$.
- **Fail-Safe Interlocks:** Because NFT gullies hold negligible buffering water, a pump outage causes permanent wilting within **15–30 minutes** under high polyhouse sun. Always pair `GPIO 26` pump control with a low-water-level cutoff (`WaterLevelMin >= 70%`), redundant circulation pumps or inline flow switches, and an immediate `connection` watchdog alert (`15s`).

### 3.2 DWC / RDWC (Deep Water Culture & Recirculating DWC)
- **Aeration Sizing:** Target **`0.5–1.0 L/min` of air per `1 L` of reservoir volume** via linear diaphragm air pumps and fine-pore diffusers (or Venturi injectors in RDWC return manifolds). Keep `DO >= 6.5 mg/L`.
- **Chiller & Light Exclusion:** Maintain reservoir temperature **`18–21°C`** (`TempMin = 18`, `TempMax = 22`). Use opaque food-grade lids and foil insulation to block PAR light and prevent algal bloom.
- **pH Stability Advantage:** Large water volume per plant provides strong thermal and pH inertia, making DWC forgiving for lettuce, basil, and fruiting raft trials.

### 3.3 Dutch Buckets (Bato Buckets — Vine Crops)
- **Media & Siphon:** `70/30` Coco Coir / Perlite or expanded clay/perlite with a `5 cm` internal bottom elbow siphon reservoir for emergency buffer.
- **P1 / P2 / P3 Solar-Driven Pulse Steering:**
  - **P1 (Morning Ramp — 2h after sunrise):** Short frequent pulses (`3–5%` substrate VWC shot size) to raise root-zone moisture from overnight dry-back back to container capacity without shock.
  - **P2 (Midday Steady — Peak PAR):** Solar-cadenced pulses maintaining **`15–25%` daily leachate drain fraction**. Monitor drain EC vs. feed EC: keep **$\Delta\text{EC} = \text{EC}_{\text{drain}} - \text{EC}_{\text{feed}} \le +0.5\text{ mS/cm}$** (`+0.8` max during heavy generative fruit load).
  - **P3 (Pre-Sunset Cutoff — 2h before sunset):** Stop irrigation to achieve **`12–20%` overnight substrate dry-back** (`15–20%` for generative tomato steering; `12–15%` for bell pepper), driving root oxygenation and generative flower-to-fruit balance.
- **Two-Part Nutrient Separation:** Never mix concentrated Calcium Nitrate (**Tank A**) directly with Sulfates/Phosphates (**Tank B**) in a single stock tank—calcium sulfate ($\text{CaSO}_4$) precipitates irreversibly and clogs drip emitters. Inject into the mixing tank sequentially with dead-time mixing.

### 3.4 Drip Fertigation (Coco Coir / Perlite Slabs & Gutters)
- **Emitter Uniformity:** Use pressure-compensating (`2 L/h`) drip stakes with anti-drain check valves (`0.3–0.4 bar` cracking pressure) so entire rows start and stop simultaneously.
- **Salt Flushing:** For salt-sensitive crops like Albion strawberries, maintain drain $\text{EC} < 1.6\text{ mS/cm}$ and `15–20%` runoff to purge sodium and chloride accumulation.

### 3.5 High-Pressure Aeroponics (HPA)
- **Droplet Spectrum & Pressure:** Operate diaphragm booster pump + bladder accumulator at **`80–100 PSI` (`5.5–6.9 bar`)** through anti-drip ruby-orifice nozzles (`50 µm` droplet median). Avoid ultrasonic foggers for primary fertigation (they separate heavy mineral salts and heat the reservoir).
- **Duty Cycle:**
  - Seedling / Propagation: **`4s ON / 180s OFF`** daytime (`4s ON / 360s OFF` night).
  - Vegetative Greens: **`5s ON / 240s OFF`** (fits cleanly within HydroFlow's `pump_duration` `1–300s` non-blocking firmware timer).
- **Thermal & Clog Defense:** Keep root mist chamber insulated (`< 21°C`) and install `100–120 mesh` (`125 µm`) inline Y-strainers ahead of nozzles.

### 3.6 Polyhouse Climate Equipment Interlocks
1. **HAF (Horizontal Air Flow) Circulation Fans:** Run continuously (except during active fogging) at `0.3–0.5 m/s` canopy airspeed to break leaf boundary layers, equalize temperature stratification, and eliminate localized dew-point condensation.
2. **Roof & Side Roll-Up Vents:** Modulate incrementally above setpoint temperature; lock out $\text{CO}_2$ enrichment (`800–1000 ppm`) whenever vents open `> 15%` to avoid wasting gas.
3. **Aluminet Shade Screens (`35–50%`):** Deploy automatically when midday PAR exceeds `950 µmol/m²/s` or `VPD > 1.55 kPa` to cut sensible heat load on fruiting trusses.
4. **Pad-and-Fan Evaporative Cooling:** Effective when outdoor wet-bulb depression allows cooling; interlock with exhaust fans and disable when indoor `RH > 80%` (evaporative pads lose cooling efficiency and trigger fungal disease above `80% RH`).

---

## 4. Multi-Stage Crop Phenology Setpoint Matrix

All values below are sourced directly from `CROP_PROFILES` in [`iot-frontend/src/lib/agronomy.ts`](../iot-frontend/src/lib/agronomy.ts) (TDS shown on the `500` NaCl scale matching `ESP32Firmware.ino`):

| Crop & Recommended Systems | Growth Stage | $\text{EC}_{25}$ ($\text{mS/cm}$) | TDS (`500` ppm) | pH | Water Temp ($^\circ\text{C}$) | RH (%) | Leaf VPD ($\text{kPa}$) | DLI ($\text{mol/m}^2/\text{d}$) | Day / Night Air ($^\circ\text{C}$) |
|---|---|---|---|---|---|---|---|---|---|
| **Indeterminate Vine Tomato** (`DUTCH_BUCKET`, `POLYHOUSE`, `DRIP`) | Seedling | `1.2–1.5` | `600–750` | `5.5–5.9` | `20.0–22.0` | `65–78` | `0.60–0.85` | `14–18` | `22–25` / `18–20` |
| | Vegetative | `1.8–2.2` | `900–1100` | `5.6–6.0` | `19.0–22.0` | `60–72` | `0.80–1.10` | `20–25` | `23–27` / `18–20` |
| | Flowering | `2.2–2.8` | `1100–1400` | `5.6–6.0` | `19.0–22.0` | `55–68` | `1.00–1.30` | `24–30` | `24–28` / `17–19` |
| | Fruiting | `2.8–3.6` | `1400–1800` | `5.7–6.2` | `19.0–22.0` | `52–66` | `1.10–1.50` | `25–35` | `24–28` / `16–18` |
| **Polyhouse Bell Pepper** (`DUTCH_BUCKET`, `POLYHOUSE`, `DRIP`) | Vegetative | `1.8–2.2` | `900–1100` | `5.6–6.0` | `19.0–22.0` | `60–72` | `0.80–1.10` | `18–24` | `23–27` / `18–20` |
| | Flowering | `2.2–2.6` | `1100–1300` | `5.6–6.0` | `19.0–22.0` | `58–70` | `0.90–1.25` | `22–28` | `23–26` / `17–19` |
| | Fruiting | `2.5–3.0` | `1250–1500` | `5.7–6.1` | `19.0–22.0` | `55–68` | `1.00–1.35` | `24–30` | `24–27` / `18–20` |
| **English Cucumber** (`DUTCH_BUCKET`, `POLYHOUSE`, `DRIP`) | Vegetative | `1.6–2.0` | `800–1000` | `5.5–5.9` | `20.0–22.5` | `65–78` | `0.70–1.00` | `18–24` | `24–28` / `19–21` |
| | Fruiting | `2.2–2.7` | `1100–1350` | `5.6–6.0` | `20.0–22.5` | `60–75` | `0.90–1.30` | `25–32` | `25–29` / `18–20` |
| **Butterhead & Romaine Lettuce** (`NFT`, `DWC`, `POLYHOUSE`) | Seedling | `0.8–1.0` | `400–500` | `5.6–6.0` | `19.0–21.0` | `65–80` | `0.50–0.75` | `10–12` | `20–22` / `17–19` |
| | Vegetative | `1.2–1.6` | `600–800` | `5.6–6.2` | `18.0–21.0` | `55–70` | `0.80–1.10` | `14–17` | `20–24` / `16–18` |
| | Harvest (48h taper) | `1.0–1.4` | `500–700` | `5.8–6.2` | `18.0–20.0` | `55–68` | `0.80–1.10` | `14–16` | `18–22` / `15–17` |
| **Genovese Sweet Basil** (`NFT`, `DWC`) | Seedling | `0.8–1.1` | `400–550` | `5.6–6.0` | `20.0–22.0` | `60–75` | `0.55–0.85` | `12–15` | `22–25` / `19–21` |
| | Vegetative | `1.4–2.0` | `700–1000` | `5.6–6.2` | `20.0–23.0` | `50–68` | `0.80–1.20` | `16–22` | `24–28` / `18–21` |
| **Albion Strawberry** (`DRIP`, `NFT`, `POLYHOUSE`) | Vegetative | `1.0–1.2` | `500–600` | `5.5–5.8` | `18.0–20.0` | `60–72` | `0.70–1.00` | `16–20` | `20–24` / `12–15` |
| | Fruiting | `1.3–1.8` | `650–900` | `5.5–6.0` | `18.0–20.0` | `55–68` | `0.85–1.20` | `20–25` | `20–24` / `10–13` |
| **HPA Aeroponic Greens** (`AEROPONICS`) | Seedling | `0.9–1.2` | `450–600` | `5.6–6.0` | `18.5–20.5` | `65–80` | `0.55–0.85` | `12–15` | `20–23` / `17–19` |
| | Vegetative | `1.5–2.0` | `750–1000` | `5.6–6.1` | `18.0–20.5` | `55–70` | `0.85–1.15` | `15–20` | `21–25` / `16–19` |
