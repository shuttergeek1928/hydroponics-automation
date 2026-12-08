# ESP32 Hardware Wiring & Module Pinout Documentation

Complete pin-to-pin wiring reference and connection diagrams for every sensor and actuator supported by [`ESP32Firmware.ino`](../firmware/ESP32Firmware/ESP32Firmware.ino) and [`ESP32FirmwareSerialMonitor.ino`](../firmware/ESP32FirmwareSerialMonitor/ESP32FirmwareSerialMonitor.ino).

---

## 1. Master System Connection Overview

```mermaid
flowchart LR
    subgraph ESP32["ESP32 DevKitC / Wrover"]
        V3["3V3 (3.3V Out)"]
        V5["5V / VIN"]
        GND["GND"]
        G32["GPIO 32 (ADC1_CH4)"]
        G33["GPIO 33 (ADC1_CH5)"]
        G34["GPIO 34 (ADC1_CH6)"]
        G35["GPIO 35 (ADC1_CH7)"]
        G36["GPIO 36 / VP (ADC1_CH0)"]
        G26["GPIO 26 (Digital Out)"]
        G2["GPIO 2 (Built-in LED)"]
    end

    subgraph ACTIVE["Active Sensors (Enabled in Firmware)"]
        TDS["Gravity Analog TDS Sensor"]
        MOIST["Soil / Root Moisture Sensor"]
        WL["Water Level Sensor"]
    end

    subgraph FUTURE["Optional Analog Sensors (Disabled by Default)"]
        PH["Analog pH Probe Module"]
        DO["Dissolved Oxygen Probe"]
    end

    subgraph ACTUATORS["Actuators"]
        RELAY["5V Relay Module"]
        PUMP["12V/24V Peristaltic Pump"]
    end

    V3 --> TDS & MOIST & WL & PH & DO
    GND --> TDS & MOIST & WL & PH & DO & RELAY
    V5 --> RELAY

    TDS -- "A / Signal (0–2.3V)" --> G32
    MOIST -- "AO / Analog Out (1.11–3.10V)" --> G33
    WL -- "S / Signal (0–1.77V)" --> G34
    DO -- "Signal (0–3.3V)" --> G35
    PH -- "Po / Signal (0–3.3V)" --> G36

    G26 -- "IN (3.3V Logic)" --> RELAY
    RELAY -- "COM / NO Switch" --> PUMP
```

---

## 2. Master Pin Assignment Table

> **Why ADC1 Only?** On the ESP32, **ADC2** pins conflict with the Wi-Fi driver. All analog sensors are wired exclusively to **ADC1 (`GPIO 32–36`)** so `analogRead()` works reliably alongside Wi-Fi and WebSockets.

| Module | Firmware Flag | Current State | ESP32 Pin | Channel / Mode | Power Supply | Signal Range |
|---|---|---|---|---|---|---|
| **Gravity Analog TDS Sensor** | `ENABLE_TDS_SENSOR` | `true` (Active) | `GPIO 32` | `ADC1_CH4` (Analog In) | `3V3` + `GND` | `0.00V – 2.30V` |
| **Soil / Root Moisture Sensor** | `ENABLE_MOISTURE_SENSOR` | `true` (Active) | `GPIO 33` | `ADC1_CH5` (Analog In) | `3V3` + `GND` | `3.10V` (Dry) – `1.11V` (Wet) |
| **Water Level Sensor** | `ENABLE_WATER_LEVEL_SENSOR` | `true` (Active) | `GPIO 34` | `ADC1_CH6` (Input-only) | `3V3` + `GND` | `0.00V` (Dry) – `1.77V` (Full) |
| **Analog pH Probe** | `ENABLE_PH_SENSOR` | `false` | `GPIO 36` (`VP`) | `ADC1_CH0` (Input-only) | `3V3` (or `5V` w/ divider) | `0.00V – 3.30V` (`1.65V` @ pH 7) |
| **Dissolved Oxygen Probe** | `ENABLE_DO_SENSOR` | `false` | `GPIO 35` | `ADC1_CH7` (Input-only) | `3V3` + `GND` | `0.00V – 3.30V` |
| **Peristaltic Pump Relay** | Always initialized | Active | `GPIO 26` | Digital `OUTPUT` | `5V/VIN` + `GND` | `3.3V` logic (`HIGH` = ON) |
| **Status LED** | Always initialized | Active | `GPIO 2` | Digital `OUTPUT` | Onboard | Built-in LED (`HIGH` = ON) |

> **Electrical Safety Warning:** ESP32 GPIOs are **NOT 5V-tolerant**. Always power analog sensors from **`3V3`** (or use a voltage divider if a module requires 5V) so no analog signal pin ever exceeds `3.3V`.

---

## 3. ESP32 DevKitC Pinout Quick Map

```text
                       ┌───────────────────────┐
                       │    ESP32 DevKitC      │
                       │     (USB at Bottom)   │
                       ├───────────────────────┤
             3.3V Out ─┤ 3V3               GND ├─ Common Ground
                       │ EN             GPIO23 │
      pH Probe (Po) ──▶┤ GPIO36 (VP)    GPIO22 │
                       │ GPIO39 (VN)       TX0 │
   Water Level (S) ───▶┤ GPIO34            RX0 │
      DO Probe (A) ───▶┤ GPIO35         GPIO21 │
     TDS Probe (A) ───▶┤ GPIO32            GND ├─ Common Ground
 Soil Moisture (AO) ──▶┤ GPIO33         GPIO19 │
                       │ GPIO25         GPIO18 │
    Pump Relay (IN) ◀──┤ GPIO26          GPIO5 │
                       │ GPIO27         GPIO17 │
                       │ GPIO14         GPIO16 │
                       │ GPIO12          GPIO4 │
       Common Ground ──┤ GND             GPIO0 │
                       │ GPIO13          GPIO2 ├─ Built-in Status LED
                       │ D2             GPIO15 │
                       │ D3                 D1 │
                       │ CMD                D0 │
    Relay Coil (VCC) ◀─┤ 5V / VIN          CLK │
                       └───────────────────────┘
```

---

## 4. Module-by-Module Connection Guides

### 4.1 Gravity Analog TDS Sensor (`GPIO 32`)
Measures nutrient solution concentration (Total Dissolved Solids in ppm) with a 30-sample median filter sampled every `40 ms` and temperature-compensated to `25°C`.

| TDS Board Pin | ESP32 Pin | Notes |
|---|---|---|
| `+` (VCC) | **`3V3`** | Safe 3.3V supply (keeps output ≤ 2.3V) |
| `-` (GND) | **`GND`** | Common ground |
| `A` (Signal) | **`GPIO 32`** | `PIN_TDS_PROBE` (`ADC1_CH4`) |
| 2-pin XH2.54 Jack | TDS Waterproof Probe | Connect probe cable to the white 2-pin socket on the TDS board |

```text
[TDS Probe] ===> [Gravity TDS Board]
                    ├── (+) ──────────────▶ [ESP32 3V3]
                    ├── (-) ──────────────▶ [ESP32 GND]
                    └── (A) ──────────────▶ [ESP32 GPIO 32]
```

- **Firmware Constants:** `TDS_FACTOR = 0.5`, `TDS_K_VALUE = 1.0`, `TDS_DEFAULT_TEMP_C = 25.0`.

---

### 4.2 Soil / Root Zone Moisture Sensor (`GPIO 33`)
Measures root-zone / substrate moisture (`0–100%`). Uses **inverted** 2-point calibration (high voltage = dry, low voltage = wet) with 10-sample averaging.

| Moisture Module Pin | ESP32 Pin | Notes |
|---|---|---|
| `VCC` / `+` | **`3V3`** | Power from 3.3V only |
| `GND` / `-` | **`GND`** | Common ground |
| `AO` / `AOUT` / `S` | **`GPIO 33`** | `PIN_MOISTURE` (`ADC1_CH5`) |
| `DO` *(if present)* | *Not connected* | Firmware reads analog output only |

```text
[Soil Moisture Sensor]
   ├── VCC (+) ───────────────────────────▶ [ESP32 3V3]
   ├── GND (-) ───────────────────────────▶ [ESP32 GND]
   ├── AO (Analog Out) ───────────────────▶ [ESP32 GPIO 33]
   └── DO (Digital Out) ──────────────────  (Leave disconnected)
```

- **Calibrated Endpoints (in firmware):**
  - `MOISTURE_DRY_VOLTAGE = 3.10f` → **`0%`** (probe dry in open air)
  - `MOISTURE_WET_VOLTAGE = 1.11f` → **`100%`** (sensing blade fully dipped in water)
- **Physical Care:** Only insert the sensing blade up to the white line. Keep the top PCB/electronics dry.

---

### 4.3 Water Level Sensor (`GPIO 34`)
Measures reservoir fill percentage (`0–100%`) using 2-point voltage calibration with 10-sample averaging.

| Water Level Pin | ESP32 Pin | Notes |
|---|---|---|
| `+` (VCC) | **`3V3`** | Power from 3.3V only |
| `-` (GND) | **`GND`** | Common ground |
| `S` (Signal) | **`GPIO 34`** | `PIN_WATER_LEVEL` (`ADC1_CH6`, input-only) |

```text
[Water Level Sensor]
   ├── (+) VCC ───────────────────────────▶ [ESP32 3V3]
   ├── (-) GND ───────────────────────────▶ [ESP32 GND]
   └── (S) Signal ────────────────────────▶ [ESP32 GPIO 34]
```

- **Calibrated Endpoints (in firmware):**
  - `WATER_LEVEL_DRY_VOLTAGE = 0.00f` → **`0%`** (completely dry)
  - `WATER_LEVEL_FULL_VOLTAGE = 1.77f` → **`100%`** (parallel traces fully submerged)
- **Physical Care:** Submerge **only the parallel conductive traces**; keep the top electronic components and header pins above water.

---

### 4.4 Peristaltic Pump & Relay Module (`GPIO 26`)
Controls nutrient dosing or irrigation via a relay module. Wired **Normally Open (`NO`)** so a rebooting or powered-off ESP32 always leaves the pump OFF.

| Relay Control Pin | ESP32 Pin | Notes |
|---|---|---|
| `VCC` | **`5V` / `VIN`** | 5V relay coil supply |
| `GND` | **`GND`** | Common ground with ESP32 |
| `IN` | **`GPIO 26`** | `PUMP_RELAY_PIN` (`HIGH` = ON, `LOW` = OFF) |

| Relay Load Terminal | Pump Power Connection | Notes |
|---|---|---|
| `COM` | `12V / 24V PSU (+)` | Positive supply from external pump power adapter |
| `NO` (Normally Open) | `Peristaltic Pump (+)` | Pump receives power only when relay is energized |
| `NC` (Normally Closed) | *Not connected* | Leave open |
| *(Direct)* | `12V / 24V PSU (-)` → `Peristaltic Pump (-)` | Return path to pump power supply |

```text
Control Side (Low Voltage):
  [ESP32 5V/VIN] ─────────────────────────▶ [Relay VCC]
  [ESP32 GND]    ─────────────────────────▶ [Relay GND]
  [ESP32 GPIO 26]─────────────────────────▶ [Relay IN]

Load Side (12V / 24V Pump):
  [Pump PSU (+)] ─────────────────────────▶ [Relay COM]
  [Relay NO]     ──────┬──────────────────▶ [Peristaltic Pump (+)]
                       │  ▲ 1N4007 Diode (Cathode to +, Anode to -)
  [Pump PSU (-)] ──────┴──────────────────▶ [Peristaltic Pump (-)]
  [Relay NC]     ─────────────────────────  (Leave disconnected)
```

> **Note:** Place a reverse-biased **1N4007 flyback diode** across the pump motor terminals to suppress inductive spikes that can reset the ESP32.

---

### 4.5 Status LED (`GPIO 2`)
Uses the ESP32 board's built-in blue LED (`STATUS_LED_PIN = 2`). No external wiring is required. If connecting an external indicator LED to `GPIO 2`, add a `220 Ω – 330 Ω` current-limiting resistor in series to `GND`.

---

### 4.6 Optional / Future Expansion Sensors (Disabled by Default)

#### Analog pH Probe (`GPIO 36 / VP`)
Set `#define ENABLE_PH_SENSOR true` once wired.

| pH Module Pin | ESP32 Pin | Notes |
|---|---|---|
| `VCC` | `3V3` (or `5V` if board requires it) | If powered by `5V`, verify `Po` never exceeds `3.3V` (add a `10kΩ / 20kΩ` voltage divider) |
| `GND` | **`GND`** | Common ground |
| `Po` (Analog Out) | **`GPIO 36` (`VP`)** | `PIN_PH_PROBE` (`ADC1_CH0`, input-only) |

- **Firmware Formula:** `pH = 7.0 + (1.65 - voltage) * 3.5` (calibrated at `1.65V` for `pH 7.00`).

#### Dissolved Oxygen Probe (`GPIO 35`)
Set `#define ENABLE_DO_SENSOR true` once wired.

| DO Module Pin | ESP32 Pin | Notes |
|---|---|---|
| `VCC` | **`3V3`** | 3.3V power |
| `GND` | **`GND`** | Common ground |
| `A` / Signal | **`GPIO 35`** | `PIN_DO_PROBE` (`ADC1_CH7`, input-only) |

#### Digital Sensors (Reserved / TODO in Firmware)
- **Water Temperature (DS18B20 OneWire):** Recommended pin `GPIO 4` (with `4.7kΩ` pull-up resistor between Data and `3V3`).
- **Ambient Temp & Humidity (DHT22):** Recommended pin `GPIO 15` or `GPIO 16` (powered from `3V3`).

---

## 5. Whitelisted Safe Output GPIOs (Remote `gpio_write`)

The firmware allows remote `gpio_write` commands only on these safe output pins (`SAFE_OUTPUT_GPIOS` in `ESP32Firmware.ino`):

`GPIO 2, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27`

*(Input-only pins `34–39` and flash/strapping pins `6–11` are intentionally excluded.)*

---

## 6. Breadboard Power Rail Checklist
When connecting multiple 3.3V sensors (TDS, Soil Moisture, Water Level):
1. Run one jumper from **ESP32 `3V3`** to the breadboard **`+` rail**.
2. Run one jumper from **ESP32 `GND`** to the breadboard **`-` rail**.
3. Connect each sensor's `VCC` to the `+` rail and `GND` to the `-` rail.
4. Connect each sensor's signal wire directly to its dedicated ESP32 ADC1 pin (`GPIO 32`, `33`, `34`).
5. Keep the **5V relay coil** powered from `5V / VIN` (not the 3.3V rail), sharing only the common `GND`.
