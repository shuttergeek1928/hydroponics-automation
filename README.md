# HydroFlow — Hydroponics & Polyhouse CEA Automation Platform

**HydroFlow (v2.0)** is an end-to-end Controlled-Environment Agriculture (CEA) and hydroponics IoT automation platform. It combines non-blocking **ESP32** edge firmware, an in-process **Virtual ESP32 Hardware Simulator**, a headless **.NET 10 CLI Simulator**, an **ASP.NET Core 10** REST API + **SignalR** real-time engine backed by **SQL Server**, and a **Next.js 16 / React 19** live control console.

> **Scope & Status Note:** This repository implements the **v2.0 Single-Site / LAN CEA Platform** (telemetry ingestion, calibration, automated threshold alerting, closed-loop peristaltic pump/LED scheduling, Tinkercad-style circuit studio, and real-time SignalR hardware simulator). Multi-tenant cloud SaaS capabilities (MQTT v5 mTLS, TimescaleDB/PostgreSQL RLS, signed OTA, RBAC) are documented separately in the [Enterprise SaaS Blueprint](docs/ENTERPRISE-SAAS-BLUEPRINT.md) as the target roadmap.

---

## System Overview

```mermaid
flowchart TD
    ESP32["Physical ESP32 Node (ESP32Firmware.ino)"]
    CLISIM["C# CLI Simulator (iot-simulator .NET 10)"]
    UISIM["Web Hardware Simulator UI (/simulator)"]
    API["ASP.NET Core 10 API & SignalR Hub (/hubs/hydroponics Port 5119)"]
    BG["Background Workers (Watchdog 5s, Scheduler 15s, HardwareSimulator 1s)"]
    DB[("SQL Server / LocalDB (EF Core 10 - 8 Tables)")]
    FE["Next.js 16 / React 19 UI (Port 3000)"]

    ESP32 -- "POST /api/sensor-data (2s + inline cmds)" --> API
    ESP32 -- "GET /api/commands (staggered 1s)" --> API
    ESP32 -- "POST /api/command-confirmation" --> API

    CLISIM -- "POST /api/sensor-data & GET /api/commands" --> API
    CLISIM -- "POST /api/command-confirmation" --> API

    UISIM -- "REST / SignalR UpdateSimulatorPins" --> API
    API -- "SignalR SimulatorNodeUpdated & SimulatorSerialLog" --> UISIM

    API <--> BG
    API -- "EF Core 10 (UTC ValueConverters)" --> DB
    FE -- "REST API (/api/*)" --> API
    API -- "SignalR Live Stream (/hubs/hydroponics)" --> FE
```

### Core Implemented Capabilities (v2.0)

- **Low-Latency Edge & Simulator Loop:** Physical ESP32 nodes (`firmware/ESP32Firmware/ESP32Firmware.ino`) and the CLI simulator (`iot-simulator/Program.cs`) post form-urlencoded telemetry every **2 seconds** (`sensor_interval` configurable `1–3600s`), receive inline pending commands in the `POST /api/sensor-data` response, stagger `GET /api/commands` at **1000 ms** mid-cycle, and immediately flush out-of-band telemetry whenever actuator state (`led_state`, `pump_state`) changes.
- **Built-In Virtual Hardware Lab (`/simulator`):** `HardwareSimulatorService` runs virtual ESP32 nodes (`ESP32_SIM_001` seeded by default) inside the `.NET 10` host with 12-bit ADC modeling, inverse Gravity TDS cubic voltage solving, closed-loop actuator physics, fault presets (`optimal`, `tds_only`, `nutrient_burn`, `ph_crash`, `low_water`), and ring-buffered serial logs.
- **Real-Time SignalR Streaming (`/hubs/hydroponics`):** Every telemetry frame, device status transition, alert creation/resolution, command lifecycle update, schedule change, circuit layout edit, and simulator pin change is pushed live to connected Next.js clients via `RealtimeProvider` (`iot-frontend/src/lib/realtime.tsx`).
- **Background Watchdog & Scheduler:** `DeviceWatchdogService` marks physical nodes offline and raises `connection` alerts after `OfflineTimeoutSeconds` (default `15s`); `ScheduleAutomationService` evaluates `AutomationSchedules` every `15s` and dispatches `led`, `pump_duration` (`1–300s`), or delayed `pump` off commands.
- **Next.js 16 / React 19 Web Console (Port `3000`):** Includes `/` (Overview with live EC & VPD), `/devices`, `/devices/[deviceId]`, `/sensors`, `/recipes` (Crop & Polyhouse Phenology Recipe Engine + VPD Calculator), `/controls`, `/schedules`, `/alerts`, `/analytics`, `/growth`, `/circuit` (Tinkercad-style breadboard studio), `/simulator` (Interactive Hardware Lab), and `/settings` (calibration offsets & alert thresholds). Powered by the CEA calculation library (`calculateVpd`, `tdsToEc`, `calculateDoSaturation`, `CROP_PROFILES`) in `iot-frontend/src/lib/agronomy.ts`.

---

## Quick Start

### Prerequisites

- **.NET 10 SDK** (`net10.0`)
- **SQL Server LocalDB** (default dev connection string in `iot-backend/appsettings.json`) or full SQL Server instance
- **Node.js 20+** and **npm**
- *(Optional)* **Arduino IDE** with ESP32 board support and `ArduinoJson` (`v6+`) for physical hardware

### 1. Database Migration (SQL Server / LocalDB)

```bash
cd iot-backend
dotnet tool install --global dotnet-ef
dotnet ef database update
```

> `Program.cs` also runs `db.Database.MigrateAsync()` and `DbSeeder.SeedAsync(db)` on startup, seeding default `SystemSettings` and 4 sample `AutomationSchedules` when the database is empty.

### 2. Start the `.NET 10` Backend (Port `5119`)

Bind to `0.0.0.0:5119` so both local browsers and physical ESP32 boards on your LAN can reach the API:

```bash
cd iot-backend
dotnet run --urls="http://0.0.0.0:5119"
```

- **Swagger UI:** `http://localhost:5119/swagger`
- **SignalR Hub:** `http://localhost:5119/hubs/hydroponics`

### 3. Start the Next.js 16 Frontend (Port `3000`)

```bash
cd iot-frontend
npm install
npm run dev
```

- **Dashboard:** `http://localhost:3000`
- **Interactive Hardware Simulator:** `http://localhost:3000/simulator`
- **Circuit & Breadboard Studio:** `http://localhost:3000/circuit`
- **Sensors & Controls:** `http://localhost:3000/sensors` and `http://localhost:3000/controls`

### 4. Run the Headless C# CLI Simulator *(Optional)*

```bash
cd iot-simulator
dotnet run
# Custom backend URL and device ID:
dotnet run -- http://localhost:5119/api ESP32_CLI_SIM_001
```

Environment variables `IOT_BACKEND_URL` and `IOT_DEVICE_ID` are also supported.

### 5. Connect a Physical ESP32 on Your LAN

1. Find your backend host LAN IPv4 address using `ipconfig` (e.g., `192.168.1.26`).
2. Allow inbound TCP port `5119` in Windows Firewall (Administrator PowerShell):
   ```powershell
   netsh advfirewall firewall add rule name="ESP32 API Access" dir=in action=allow protocol=TCP localport=5119
   ```
3. Open `firmware/ESP32Firmware/ESP32Firmware.ino` and configure:
   ```cpp
   const char *ssid = "YOUR_WIFI_SSID";
   const char *password = "YOUR_WIFI_PASSWORD";
   const char *serverURL = "http://<YOUR_BACKEND_LAN_IP>:5119/api";
   const char *deviceId = "ESP32_001";
   ```
4. Set the `ENABLE_*_SENSOR` preprocessor flags to `true` **only** for sensors physically wired to your board (`ENABLE_TDS_SENSOR` is `true` by default). For offline bench testing without Wi-Fi, flash `firmware/ESP32FirmwareSerialMonitor/ESP32FirmwareSerialMonitor.ino` at `115200` baud.

---

## ESP32 GPIO Pinout & Simulator Mapping

All analog sensors use **ESP32 ADC1** channels because **ADC2** cannot be used concurrently with Wi-Fi. Enabled analog pins use `ADC_11db` attenuation.

| GPIO Pin | Channel / Bus | Signal / Role | Physical Firmware (`ESP32Firmware.ino`) | Virtual Simulator (`HardwareSimulatorService`) | Notes / Electrical Range |
|---|---|---|---|---|---|
| `GPIO 32` | `ADC1_CH4` | Nutrient TDS (`tds`, ppm) | `PIN_TDS_PROBE` (30-sample median, 40ms, eFuse `analogReadMilliVolts`) | `ADC_INPUT` — DFRobot Gravity TDS Probe | `0–2.3V` output, cubic temp-compensated (`25°C` ref) |
| `GPIO 36` | `ADC1_CH0` (`VP / A0`) | Reservoir pH (`ph`, `0–14`) | `PIN_PH_PROBE` | `ADC_INPUT` — Analog pH Probe | `0–3.3V` (`1.65V` neutral reference in firmware) |
| `GPIO 34` | `ADC1_CH6` | Water Level (`waterLevel`, `%`) | `PIN_WATER_LEVEL` (input-only pin) | `ADC_INPUT` — Water Level Sensor | `0–3.3V` linear `0–100%` |
| `GPIO 35` | `ADC1_CH7` | Dissolved Oxygen (`dissolvedOxygen`, `mg/L`) | `PIN_DO_PROBE` (input-only pin) | `ADC_INPUT` — Dissolved Oxygen Probe | `0–3.3V` (`(16/3) * V` placeholder mapping) |
| `GPIO 33` | `ADC1_CH5` | Root Zone Moisture (`moisture` / `sensorValue`, `%`) | `PIN_MOISTURE` (`ENABLE_MOISTURE_SENSOR`, `analogReadMilliVolts`) | `ADC_INPUT` — Root Zone Moisture Probe | `0–3.3V` linear `0–100%` |
| `GPIO 4` | `OneWire` | Water Temperature (`temperature`, `°C`) | Reserved OneWire pin (`readWaterTempSensor` TODO stub) | `DIGITAL_INPUT` — DS18B20 Water Temperature | Requires `4.7 kΩ` pull-up to `3.3V` for physical DS18B20 |
| `GPIO 15` | `DHT22` | Ambient Temp & Humidity (`ambientTemp`, `humidity`) | `readAmbientTempSensor` / `readHumiditySensor` TODO stubs | `DIGITAL_INPUT` — Ambient Temp & Humidity | `3.3V` digital single-wire bus |
| `GPIO 26` | Digital Output | Peristaltic Pump Relay (`pump_state`) | `PUMP_RELAY_PIN` (Active-HIGH; in `SAFE_OUTPUT_GPIOS`) | `DIGITAL_OUTPUT` — Relay CH1 (`0V / 3.3V`) | High-side series wiring: `PSU (+) -> COM`, `NO -> Pump (+)` |
| `GPIO 2` | Digital Output | Built-in Status / Grow LED (`led_state`) | `STATUS_LED_PIN` (in `SAFE_OUTPUT_GPIOS`) | `DIGITAL_OUTPUT` — Status & Grow LED (`0V / 3.3V`) | Immediate telemetry sync on toggle |

---

## Documentation Index

| Document | Audience & Focus |
|---|---|
| [docs/PROJECT-SPEC.md](docs/PROJECT-SPEC.md) | **v2.0 Technical Specification:** Firmware protocol, complete REST & SignalR contract across all 10 controllers, 6 command types, relay wiring, and SQL Server ER diagram. |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | **Staff Architecture Deep Dive:** 4 Mermaid architecture diagrams, end-to-end SignalR sequence flow, command retry state machine, EF Core schema/indexes, background workers, and UTC serialization guarantees. |
| [docs/AGRONOMY-AND-POLYHOUSE-CEA-GUIDE.md](docs/AGRONOMY-AND-POLYHOUSE-CEA-GUIDE.md) | **CEA & Agronomy Reference:** Polyhouse climate control, VPD & DO saturation physics, $\text{EC}_{25}$/TDS scales, NFT/DWC/Dutch Bucket/Drip/Aeroponics engineering playbooks, and 7-crop phenology matrix. |
| [docs/ENTERPRISE-SAAS-BLUEPRINT.md](docs/ENTERPRISE-SAAS-BLUEPRINT.md) | **Enterprise Public SaaS Roadmap:** Multi-tenant cloud-to-edge architecture (MQTT v5 mTLS, TimescaleDB + RLS, Redis backplane, signed A/B OTA, multi-part peristaltic dosing, RBAC, and SaaS tiering). |
| [docs/HARDWARE-AND-SIMULATOR-GUIDE.md](docs/HARDWARE-AND-SIMULATOR-GUIDE.md) | **Hardware & Simulator Field Guide:** Physical ESP32 ADC1/relay wiring safety, Gravity TDS & Nernst pH calibration, `/simulator` lab workflows, and `iot-simulator` CLI usage. |
