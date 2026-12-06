# Hardware Wiring, Probe Calibration & Simulator Field Guide

This practical field guide covers:
1. Safe physical **ESP32 Wrover / DevKitC** wiring (`3.3V` analog safety vs. `5V` relay coil isolation)
2. **DFRobot Gravity TDS** cubic + eFuse ADC1 calibration & **Nernst pH** calibration
3. Offline serial bench testing (`ESP32FirmwareSerialMonitor.ino`)
4. Using the built-in **Web Hardware Simulator (`/simulator`)** alongside `/` and `/sensors`
5. Running the headless **C# CLI Simulator (`iot-simulator`)**

---

## 1. Physical ESP32 Wiring & Electrical Safety

### 1.1 Why Only ADC1 Pins (`GPIO 32–36`) Are Used

On the ESP32, **ADC2** (`GPIO 0, 2, 4, 12–15, 25–27`) shares hardware resources with the **Wi-Fi driver**. Calling `analogRead()` on any ADC2 pin while `WiFi.status() == WL_CONNECTED` fails or produces corrupted readings. HydroFlow therefore pins all analog sensors exclusively to **ADC1**:

| Sensor / Actuator | ESP32 Pin | ADC1 Channel / Bus | Voltage Limit | Physical Wiring Notes |
|---|---|---|---|---|
| **Gravity TDS Probe** | `GPIO 32` | `ADC1_CH4` | `0 – 2.3V` output | Power Gravity board from `3.3V` (or `5V` only if output stays `< 2.3V`, verified with multimeter); `3.3V` VCC is safest for ESP32 ADC1 |
| **Analog pH Probe** | `GPIO 36` (`VP/A0`) | `ADC1_CH0` | `0 – 3.3V` max | Input-only pin (no internal pull-up/down). If using a `5V` pH interface board (e.g., PH-4502C), verify `Po` output never exceeds `3.3V`—use a `10kΩ / 20kΩ` voltage divider if needed |
| **Water Level Sensor** | `GPIO 34` | `ADC1_CH6` | `0 – 3.3V` max | Input-only pin; power analog resistive/ultrasonic divider from `3.3V` |
| **Dissolved Oxygen Probe** | `GPIO 35` | `ADC1_CH7` | `0 – 3.3V` max | Input-only pin; calibrate zero-oxygen and saturated air points before enabling |
| **Peristaltic Pump Relay** | `GPIO 26` | Digital `OUTPUT` | `3.3V` logic signal | Drives optocoupler/transistor `IN` on relay module |
| **Status / Grow LED** | `GPIO 2` | Digital `OUTPUT` | `3.3V` | Drives built-in LED (`STATUS_LED_PIN`) |

> **Electrical Warning:** ESP32 GPIO pins are **NOT 5V-tolerant**. Never feed a `5V` analog signal directly into `GPIO 32–36`. Keep `ENABLE_*_SENSOR` set to `false` in `ESP32Firmware.ino` for any unconnected analog pin so floating EMI noise never triggers false readings or alerts.

### 1.2 High-Side Series Relay Wiring (`GPIO 26`)

Wire the peristaltic pump on the **Normally Open (`NO`)** relay contact so a powered-off or rebooting ESP32 (`GPIO 26 = LOW`) always leaves the pump de-energized:

```text
[12V / 24V Pump PSU (+)] ───────▶ [Relay COM]
[Relay NO]               ───────▶ [Peristaltic Pump (+)]
[12V / 24V Pump PSU (-)] ───────▶ [Peristaltic Pump (-)]
[Relay NC]               ───────▶ (Leave Disconnected)

[ESP32 GPIO 26]          ───────▶ [Relay IN]
[ESP32 GND]              ───────▶ [Relay GND] (Common ground with ESP32)
[ESP32 5V / VIN]         ───────▶ [Relay VCC] (5V coil modules need 5V VCC; opto-isolated IN triggers from 3.3V)
```

- **Active-HIGH vs. Active-LOW Modules:** `ESP32Firmware.ino` drives `PUMP_RELAY_PIN` `HIGH` to turn the pump ON and `LOW` to turn it OFF (`digitalWrite(PUMP_RELAY_PIN, LOW)` in `setup()` and `restart`). If your relay board energizes on `LOW`, invert the logic in `ESP32Firmware.ino` or use a high-level-triggered relay module.
- **Inductive Flyback Protection:** For 12V/24V DC peristaltic motors, place a reverse-biased **1N4007 flyback diode** across the pump motor terminals (`cathode` to `+`, `anode` to `-`) to prevent inductive voltage spikes from resetting the ESP32 over Wi-Fi.

---

## 2. Sensor Calibration Procedures

### 2.1 Offline Bench Verification (`ESP32FirmwareSerialMonitor.ino`)

Before connecting to Wi-Fi or the `.NET 10` backend, flash [`firmware/ESP32FirmwareSerialMonitor/ESP32FirmwareSerialMonitor.ino`](../firmware/ESP32FirmwareSerialMonitor/ESP32FirmwareSerialMonitor.ino) and open the Arduino Serial Monitor at **`115200` baud**:

- It mirrors the exact `ENABLE_*_SENSOR` flags, `ADC_11db` attenuation, `40 ms` TDS sampling interval, and `30`-sample median filter from `ESP32Firmware.ino`.
- Every `2 seconds` it prints raw ADC count, calibrated millivolts (`analogReadMilliVolts`), sample buffer fill (`30/30`), and calculated ppm:
  ```text
  - TDS (Nutrients):    706.5 ppm (Raw ADC: 1512, 1.352 V, 30/30 samples)
  ```

### 2.2 Gravity TDS Cubic + ESP32 eFuse ADC1 Calibration

`ESP32Firmware.ino` implements three layers of accuracy for the DFRobot Gravity Analog TDS probe on `GPIO 32`:

1. **Dry-Probe Floor Clamp (`rawAdc == 0`):** ESP32 eFuse ADC1 calibration (`analogReadMilliVolts()`) maps `rawAdc == 0` to a `~142 mV` floor under `ADC_11db`. Checking `(rawAdc == 0) ? 0 : analogReadMilliVolts(PIN_TDS_PROBE)` prevents phantom `~65 ppm` readings when the probe is dry in air.
2. **30-Sample Non-Blocking Median Filter:** `sampleTdsSensor()` runs every `40 ms` (`1.2s` full window) and computes `getMedianNum()` to reject pump EMI and AC ripple spikes.
3. **Temperature Compensation & Cubic Polynomial:**
   - Guards against `0.0°C` / faulty temp readings (`waterTempC <= 0.5 || waterTempC > 60.0` falls back to `TDS_DEFAULT_TEMP_C = 25.0°C`) to prevent `8x` polynomial spikes.
   - Normalizes voltage: $V_{\text{comp}} = V_{\text{avg}} / (1.0 + 0.02 \cdot (T_{\text{water}} - 25.0))$.
   - Evaluates cubic curve: $\text{TDS} = (133.42 V_{\text{comp}}^3 - 255.86 V_{\text{comp}}^2 + 857.39 V_{\text{comp}}) \times 0.5 \times K$.
4. **Two-Way Calibration Adjustment:**
   - **Firmware-side:** Immerse probe in a known `1413 µS/cm` (`706.5 ppm` on `0.5` NaCl scale) calibration solution at `25°C`, read the printed value, and set `TDS_K_VALUE = 706.5 / measured_ppm`.
   - **Server-side (zero re-flash):** Adjust **TDS Factor** (`SystemSettings.CalibrationTdsFactor`) in `/settings` (`PUT /api/settings`)—applied automatically by `DeviceService.RecordSensorDataAsync` whenever `"tds"` is in `active_sensors`.

### 2.3 Analog pH Probe Calibration (`GPIO 36`)

- **Firmware Formula (`readPhSensor`):** Uses a negative Nernst slope centered at `1.65V` for `pH 7.0`:
  $$\text{pH} = 7.0 + (1.65 - V) \times 3.5 \quad (\text{clamped } 0.0 - 14.0)$$
- **Hardware Trim:** Immerse the BNC pH probe in `pH 7.00` buffer and turn the interface board's offset potentiometer until `Po` measures `1.65V` (`pH = 7.00`), or adjust **pH Offset** (`SystemSettings.CalibrationPhOffset`) in `/settings` (`PUT /api/settings`) for instant server-side zero-point correction.

> **Unified Simulator & Hardware Curve:** Both `HardwareSimulatorService.cs` (`GPIO 36` in `/simulator`) and physical `ESP32Firmware.ino` use the exact same negative Nernst slope `7.0 + (1.65 - V) * 3.5` (`V = 1.65 - (pH - 7.0) / 3.5`), so voltage and 12-bit ADC counts match 1:1 between virtual simulation and bench hardware.

---

## 3. Using the Built-In Web Hardware Simulator (`/simulator`)

The `/simulator` page connects directly to `HardwareSimulatorService` over SignalR (`/hubs/hydroponics`) and REST (`/api/simulator/*`). Because `HardwareSimulatorService` persists every simulated telemetry frame into SQL Server via `IDeviceService.RecordSensorDataAsync(..., isSimulated: true)`, **opening `/simulator` side-by-side with `/` (Dashboard) or `/sensors` exercises the entire production pipeline**:

### Side-by-Side Verification Workflow

1. Start `iot-backend` (`dotnet run --urls="http://0.0.0.0:5119"`) and `iot-frontend` (`npm run dev`).
2. Open **Window A:** `http://localhost:3000/simulator` and **Window B:** `http://localhost:3000/sensors` (or `/`).
3. Verify `ESP32_SIM_001` (`ESP32 Virtual Lab Node`) is running and streaming `2000 ms` ticks.
4. **Test Analog Pin Injection:** Drag the **pH** or **TDS** slider on `SensorPinDeck` (or click a pin on `Esp32PinoutBoard`). `RealtimeProvider.pushSimulatorPins` invokes `PUT /api/simulator/nodes/{deviceId}/pins` (or SignalR `UpdateSimulatorPins`)—watch the `12-bit ADC` raw count (`0–4095`), pin voltage (`0–3.3V`), and **Window B** `/sensors` charts update immediately.
5. **Test Scenario Presets:**
   - `Optimal Hydroponics` (`optimal`): All 8 sensors healthy (`pH 6.0`, `TDS 950`, `Temp 21.0°C`, `Level 88%`, `DO 7.4 mg/L`).
   - `TDS-Only Bench Test` (`tds_only`): Disables all channels except `GPIO 32` TDS, mirroring a single-probe ESP32 bench setup.
   - `Nutrient Burn` (`nutrient_burn`): Sets `TDS = 1850 ppm`, `pH = 5.1`, `Temp = 25.5°C`—triggers threshold alerts in `/alerts` and `AlertCreated` over SignalR.
   - `pH Acid Crash` (`ph_crash`): Drops `pH = 4.2`, `DO = 4.5 mg/L`.
   - `Low Reservoir Critical` (`low_water`): Drops `WaterLevel = 18%`, `DO = 3.6 mg/L`, cuts `PumpState = "off"`.
6. **Test Bidirectional Command Loop:** From `/controls`, issue `pump_duration = 10` or `led = on` to `ESP32_SIM_001`. Watch `GPIO 26` / `GPIO 2` light up on the `/simulator` pinout board, observe `[RX CMD #...]` in `SerialConsole`, and see the `10s` non-blocking countdown auto-shutoff complete.
7. **Spawn Multi-Node Topologies:** Click **New Virtual Node** (`POST /api/simulator/nodes`) to create additional nodes (e.g., `ESP32_SIM_002` in `DUTCH_BUCKET` or `TDS-Only` mode).

---

## 4. Running the Headless C# CLI Simulator (`iot-simulator`)

For automated testing, CI smoke runs, or terminal-only development without opening `/simulator`, run `iot-simulator`:

```bash
cd iot-simulator
dotnet run
```

### Configuration Precedence

| Setting | 1. CLI Argument | 2. Environment Variable | 3. Default |
|---|---|---|---|
| **Backend API Base URL** | `args[0]` | `IOT_BACKEND_URL` | `http://localhost:5119/api` |
| **Device ID** | `args[1]` | `IOT_DEVICE_ID` | `ESP32_CLI_SIM_001` |

Example with custom arguments:
```bash
dotnet run -- http://192.168.1.26:5119/api ESP32_BENCH_CLI
```

### CLI Simulator Behavior (`iot-simulator/Program.cs`)
- **Smooth Random-Walk + Actuator Coupling:** Updates `waterTemp`, `ph`, `tds`, `waterLevel` (auto-tops off to `88%` if `<= 22%`), `dissolvedOxygen`, `ambientTemp`, `humidity`, and `moisture` every `2000 ms` (`Pump ON` boosts DO & moisture and gradually lowers reservoir level; `LED ON` slightly warms ambient temp and lowers RH).
- **Staggered Dual-Loop Protocol:** `RunSensorLoopAsync` (`POST /api/sensor-data` every `2s`) and `RunCommandPollingAsync` (`GET /api/commands` after an initial `1000 ms` stagger, then `5000 ms` loop) execute inline and polled commands (`led`, `pump`, `pump_duration`, `sensor_interval`, `gpio_write`, `restart`), immediately waking the telemetry loop via `SignalImmediateTelemetry()` whenever `GPIO 2` or `GPIO 26` changes.
- **Note on `DeviceWatchdogService`:** Because `iot-simulator` posts via `POST /api/sensor-data` just like physical hardware (`isSimulated: false` on `HardwareController`), stopping the CLI simulator will trigger `DeviceWatchdogService` after `15s` to mark it offline and emit a `connection` alert—ideal for testing watchdog recovery!
