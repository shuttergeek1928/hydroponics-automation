# Hydroponics Automation System — Technical Specification (v2.0)

> **Document Version:** `2.0.0` (Replaces legacy v1.0 draft)  
> **Scope:** Authoritative specification of the implemented v2.0 platform (`firmware/`, `iot-backend/`, `iot-frontend/`, `iot-simulator/`). Enterprise multi-tenant SaaS extensions are specified separately in [ENTERPRISE-SAAS-BLUEPRINT.md](ENTERPRISE-SAAS-BLUEPRINT.md).

---

## 1. System Overview & Repository Layout

HydroFlow v2.0 is a real-time Controlled-Environment Agriculture (CEA) monitoring and control system built around an **ASP.NET Core 10** backend (`net10.0`, port `5119`), **SQL Server / LocalDB** via Entity Framework Core 10, a **SignalR** real-time hub (`/hubs/hydroponics`), a **Next.js 16 / React 19** web console (port `3000`), and three device/simulation endpoints:

| Component | Path | Target / Stack | Default Node ID(s) |
|---|---|---|---|
| **Production ESP32 Firmware** | `firmware/ESP32Firmware/ESP32Firmware.ino` | Arduino C++ (`ESP32 Wrover Kit / DevKitC`), `FIRMWARE_VERSION "2.0.0"` | `ESP32_001` |
| **Offline Calibration Firmware** | `firmware/ESP32FirmwareSerialMonitor/ESP32FirmwareSerialMonitor.ino` | Arduino C++ (`115200` baud Serial Monitor, no Wi-Fi/HTTP) | Bench local |
| **Backend API, Simulator & Workers** | `iot-backend/` | ASP.NET Core 10 (`net10.0`), EF Core 10, SQL Server, SignalR, Swagger | `ESP32_SIM_001` (seeded virtual node) |
| **Web Dashboard & Hardware Lab** | `iot-frontend/` | Next.js `16.2.10`, React `19.2.4`, TypeScript 5, `@microsoft/signalr` `^11.0.0`, Recharts `^3.9.2` | Multi-node console |
| **Headless CLI Simulator** | `iot-simulator/Program.cs` | .NET 10 Console App (`net10.0`), `FirmwareVersion = "2.0.0-cli"` | `ESP32_CLI_SIM_001` |

---

## 2. ESP32 Firmware & Edge Communication Protocol (`v2.0.0`)

### 2.1 Network, Timing & Memory Profile

- **Transport:** HTTP/1.1 over local Wi-Fi (`WiFi.mode(WIFI_STA)`), persistent `WiFiClient netClient` with `http.setReuse(true)` (HTTP keep-alive) and `netClient.setNoDelay(true)` (`TCP_NODELAY`).
- **Radio Stability:** `WiFi.setSleep(false)` disables ESP32 modem sleep to eliminate `100–300 ms` DTIM beacon wakeup jitter.
- **Fail-Fast Timeouts:** `HTTP_TIMEOUT = 1500` ms (`setConnectTimeout` and `setTimeout`) so transient LAN drops do not stall the non-blocking `millis()` control loop.
- **Non-Blocking Reconnect:** `checkWiFiConnection()` invokes `WiFi.reconnect()` every `15000 ms` when disconnected without tearing down driver state.
- **Telemetry Cadence:** `sensorInterval = 2000` ms (`2s` default, dynamically adjustable `1–3600s` via `sensor_interval` command). Also triggered immediately via `telemetryDirty = true` on any actuator state change (`led`, `pump`, `pump_duration` start/completion, or `gpio_write` on `GPIO 2` / `GPIO 26`).
- **Staggered Command Polling:** When `sensorInterval <= 2500` ms, `fetchPendingCommands()` (`GET /api/commands?device_id=...`) is staggered mid-cycle (`1000 ms` after upload, or `sensorInterval / 2` if `<= 1500 ms`) so GET polling never collides on the same loop tick as `POST /api/sensor-data` (which already returns inline pending commands). When `sensorInterval > 2500` ms, GET polling runs every `commandInterval = 5000` ms.
- **Zero-Fragmentation Buffers:** Outgoing payloads use stack-allocated `char postBody[512]` (telemetry) and `char postBody[384]` (confirmations). Incoming command arrays are parsed with `JsonDocument` (ArduinoJson v7+) or `StaticJsonDocument<4096>` (ArduinoJson v6).

### 2.2 Telemetry Payload (`POST /api/sensor-data`)

`HardwareController.PostSensorData` accepts **both** `application/x-www-form-urlencoded` (used by ESP32 and `iot-simulator`) and `application/json`.

| Field (`form` / JSON) | Type | Mapping & Units |
|---|---|---|
| `device_id` | `string` (required) | Unique node identifier (auto-registers `Device` row on first POST) |
| `sensor_value` | `float` | Root zone moisture (`%`) from `PIN_MOISTURE` (`GPIO 33`) / simulator; exposed as `moisture` on `SensorData` |
| `temperature` | `float` | Water temperature (`°C`) |
| `ph` | `float` | Reservoir pH (`0–14`), adjusted server-side by `SystemSettings.CalibrationPhOffset` when `"ph"` is in `active_sensors` |
| `tds` | `float` | Total Dissolved Solids (`ppm`), scaled server-side by `SystemSettings.CalibrationTdsFactor` when `"tds"` is in `active_sensors` |
| `water_level` | `float` | Reservoir fill level (`0–100%`) |
| `dissolved_oxygen` | `float` | Dissolved oxygen (`mg/L`) |
| `ambient_temp` | `float` | Greenhouse / polyhouse air temperature (`°C`) |
| `humidity` | `float` | Greenhouse / polyhouse relative humidity (`% RH`) |
| `led_state` | `string` | `"on"` / `"off"` (normalized from `on/off/1/0/true/high`) |
| `pump_state` | `string` | `"on"` / `"off"` (normalized from `on/off/1/0/true/high`) |
| `active_sensors` | `string?` | Comma-separated active channels (e.g., `"tds"` or `"ph,tds,temperature,waterLevel,dissolvedOxygen,ambientTemp,humidity,moisture"`) |
| `system` | `string?` | Optional system type (`NFT`, `DWC`, `DUTCH_BUCKET`, `DRIP`, `AEROPONICS`, `POLYHOUSE`) |
| `firmware_version` | `string?` | Firmware identifier (e.g., `"2.0.0"`, `"2.0.0-cli"`, `"2.1.0-sim"`) |
| `mac_address` | `string?` | Optional device MAC address |
| `ip_address` | `string?` | Optional device IP (falls back to `HttpContext.Connection.RemoteIpAddress`) |

---

## 3. Hardware Pinout & Relay Safety Specification

### 3.1 ESP32 GPIO Pin Assignment

All analog inputs use **ADC1** (`GPIO 32–36`) with `ADC_11db` attenuation so Wi-Fi never conflicts with **ADC2**.

| Pin | Mode / Bus | Firmware Constant | Function |
|---|---|---|---|
| `GPIO 2` | `OUTPUT` | `STATUS_LED_PIN` | Status / Grow LED indicator (default `LOW`) |
| `GPIO 26` | `OUTPUT` | `PUMP_RELAY_PIN` | Peristaltic Pump Relay control signal (Active-HIGH, default `LOW`) |
| `GPIO 32` | `ADC1_CH4` | `PIN_TDS_PROBE` | DFRobot Gravity Analog TDS probe (`30`-sample median @ `40 ms`, `analogReadMilliVolts` eFuse + `rawAdc == 0` dry guard) |
| `GPIO 36` | `ADC1_CH0` | `PIN_PH_PROBE` | Analog pH probe (`7.0 + (1.65 - V) * 3.5`, clamped `0–14`) |
| `GPIO 34` | `ADC1_CH6` | `PIN_WATER_LEVEL` | Water level sensor (`(raw / 4095) * 100%`) |
| `GPIO 35` | `ADC1_CH7` | `PIN_DO_PROBE` | Dissolved Oxygen probe (`(16/3) * V` placeholder mapping) |
| `GPIO 33` | `ADC1_CH5` | `PIN_MOISTURE` | Root Zone Moisture Probe (`0–3.3V` linear `0–100%` via `analogReadMilliVolts`) |
| `GPIO 4` | `OneWire` | Sim DS18B20 | Virtual simulator: DS18B20 Water Temp (`°C`); Physical firmware: `readWaterTempSensor` TODO stub |
| `GPIO 15` | `DHT22` | Sim DHT22 | Virtual simulator: Ambient Temp & Humidity (`°C / %RH`); Physical firmware: `readAmbientTempSensor` / `readHumiditySensor` TODO stubs |

**Whitelisted `SAFE_OUTPUT_GPIOS` for `gpio_write`:** `{2, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27}` (enforced identically across `DeviceService.cs`, `HardwareSimulatorService.cs`, `ESP32Firmware.ino`, and `iot-simulator/Program.cs`).

### 3.2 High-Side Series Relay Wiring (Peristaltic Pump)

To prevent accidental pump energization on boot or MCU reset and isolate pump load power from the `3.3V` logic rail, wire the relay in **high-side series** on the **Normally Open (NO)** contact:

```text
Pump DC Power Supply (+) ──────────▶ Relay COM (Common)
Relay NO (Normally Open) ──────────▶ Peristaltic Pump (+)
Pump DC Power Supply (-) ──────────▶ Peristaltic Pump (-)
Relay NC (Normally Closed)           [Unconnected]

ESP32 GPIO 26            ──────────▶ Relay IN (Signal)
ESP32 GND                ──────────▶ Relay GND
ESP32 5V / 3.3V          ──────────▶ Relay VCC (per relay module coil spec)
```

> **Fail-Safe Behavior:** On `setup()` and immediately upon receiving a `restart` command, the firmware forces `PUMP_RELAY_PIN` (`GPIO 26`) `LOW`, opening `COM -> NO` and stopping the pump before rebooting.

---

## 4. Complete REST API & SignalR Specification

Base URL (Development): `http://localhost:5119` (or `http://0.0.0.0:5119` for LAN access).

### 4.1 REST Controllers (10 Controllers)

| Controller | Method & Route | Caller | Description & Behavior |
|---|---|---|---|
| **HardwareController** | `POST /api/sensor-data` | ESP32 / CLI Sim | Accepts form-urlencoded or JSON telemetry, auto-registers device, applies `SystemSettings` calibration offsets, evaluates threshold alerts, claims `Pending` / retries `Sent` commands (`>20s`, max 3 attempts), persists, broadcasts SignalR events, returns `200 OK` with `DeviceCommand[]` |
| | `GET /api/commands?device_id={id}` | ESP32 / CLI Sim | Claims `Pending` commands -> marks `Sent`, updates `LastSeen`/`IsOnline`, broadcasts `CommandUpdated`; returns `204 No Content` if empty or `200 OK` with `DeviceCommand[]` |
| | `POST /api/command-confirmation` | ESP32 / CLI Sim | Accepts form-urlencoded or JSON `{ device_id, command_id, status, response }`; marks `Executed` or `Failed`, sets `ExecutedAt`, broadcasts `CommandUpdated` |
| | `GET /api/commands/queue` | Frontend UI | Lists the latest 50 commands across all statuses ordered by `CreatedAt DESC` |
| | `DELETE /api/commands/queue` | Frontend UI | Marks `Pending`/`Sent` commands `Failed` (`"Cleared from queue by operator"`), removes resolved rows, and broadcasts `CommandUpdated` |
| **DeviceController** | `GET /api/devices` | Frontend UI | Lists all `Device` rows with latest 1 `SensorData` reading (split query) |
| | `GET /api/devices/{deviceId}` | Frontend UI | Returns single `Device` with latest 50 readings & 20 commands |
| | `GET /api/devices/{deviceId}/commands?limit=50` | Frontend UI | Returns command history (`limit` clamped `1..200`) |
| | `POST /api/devices/{deviceId}/commands` | Frontend UI | Validates & queues command (`deviceId` or `"all"` for all online devices); broadcasts `CommandUpdated` and notifies `HardwareSimulatorService` for immediate pickup |
| | `PUT /api/devices/{deviceId}` | Frontend UI | Updates `Name` and `System` (`NFT`, `DWC`, etc.); broadcasts `DeviceUpdated` & `StatsUpdated` |
| | `DELETE /api/devices/{deviceId}` | Frontend UI | Removes device (cascading readings/commands); broadcasts `StatsUpdated` |
| **TelemetryController** | `GET /api/devices/{deviceId}/telemetry?hours=24` | Frontend UI | Returns historical `SensorData` (`hours` clamped `1..720`, max `2000` rows, `Timestamp DESC`) |
| | `GET /api/devices/{deviceId}/telemetry/latest` | Frontend UI | Returns latest `SensorData` row or `404` |
| **AlertsController** | `GET /api/alerts` | Frontend UI | Returns all `AlertLog` records ordered by `Timestamp DESC` |
| | `POST /api/alerts/{id}/resolve` | Frontend UI | Marks alert `Resolved = true`, sets `ResolvedAt`, broadcasts `AlertUpdated` & `StatsUpdated` |
| | `DELETE /api/alerts/resolved` | Frontend UI | Deletes resolved alerts; broadcasts `AlertsCleared` & `StatsUpdated` |
| **SchedulesController** | `GET /api/schedules` | Frontend UI | Lists `AutomationSchedule` rows ordered by `TimeStart` |
| | `POST /api/schedules` | Frontend UI | Creates schedule (auto-generates `sch-...` ID if empty); broadcasts `SchedulesUpdated` |
| | `PUT /api/schedules/{id}` | Frontend UI | Updates schedule fields; broadcasts `SchedulesUpdated` |
| | `DELETE /api/schedules/{id}` | Frontend UI | Deletes schedule; broadcasts `SchedulesUpdated` |
| **SettingsController** | `GET /api/settings` | Frontend UI | Returns global `SystemSettings` row (or defaults) |
| | `PUT /api/settings` | Frontend UI | Validates `Min < Max`, `WaterLevelMin` in `0..100`, `CalibrationTdsFactor > 0`; persists & broadcasts `SettingsUpdated` |
| **StatsController** | `GET /api/stats` | Frontend UI | Computes `SystemStatsDto` (`TotalSystems`, `ActiveSystems`, `AlertSystems`, `OnlineDevices`, `OfflineDevices`, `AveragePh`, `AverageTds`, `AverageWaterTemp`, `AverageDissolvedOxygen`) |
| **GrowthObservationsController** | `GET /api/growth` | Frontend UI | Lists `GrowthObservation` entries (`Date DESC, CreatedAt DESC`) |
| | `POST /api/growth` | Frontend UI | Creates observation (auto-generates `obs-...` ID if empty, sets `CreatedAt` UTC) |
| | `DELETE /api/growth/{id}` | Frontend UI | Deletes observation by ID |
| **CircuitController** | `GET /api/circuit/{deviceId}` | Frontend UI (`/circuit`) | Returns persisted `CircuitLayoutDto` (`ComponentsJson`, `WiresJson`, `UpdatedAt`) |
| | `POST /api/circuit/{deviceId}` | Frontend UI (`/circuit`) | Upserts `CircuitLayout` for `deviceId` and broadcasts `CircuitUpdated` |
| **SimulatorController** | `GET /api/simulator/nodes` | Frontend UI (`/simulator`) | Lists active virtual ESP32 nodes (`SimulatedNodeStateDto[]`) |
| | `POST /api/simulator/nodes` | Frontend UI (`/simulator`) | Spawns a new virtual node (`CreateSimulatedNodeDto`, supports `TdsOnlyMode`) |
| | `POST /api/simulator/nodes/{deviceId}/start` | Frontend UI (`/simulator`) | Starts virtual node tick & telemetry loop |
| | `POST /api/simulator/nodes/{deviceId}/stop` | Frontend UI (`/simulator`) | Stops virtual node, turns pump off, marks DB device offline immediately |
| | `POST /api/simulator/nodes/{deviceId}/sample` | Frontend UI (`/simulator`) | Triggers immediate ADC sample & telemetry push |
| | `PUT` / `PATCH /api/simulator/nodes/{deviceId}/pins` | Frontend UI (`/simulator`) | Patches pin values, `Enable*` flags, relays, `SensorIntervalMs` (`500..3600000`), `ClosedLoopPhysics`, optional `PushImmediately` |
| | `DELETE /api/simulator/nodes/{deviceId}` | Frontend UI (`/simulator`) | Removes a virtual simulator node from `HardwareSimulatorService` |
| | `POST /api/simulator/nodes/{deviceId}/preset` | Frontend UI (`/simulator`) | Applies named preset: `optimal`, `tds_only`, `nutrient_burn`, `ph_crash`, `low_water` |
| | `GET /api/simulator/logs?deviceId=&limit=200` | Frontend UI (`/simulator`) | Returns ring-buffered serial monitor logs (`limit` clamped `1..500`, max `300` stored per device) |
| | `DELETE /api/simulator/logs?deviceId=` | Frontend UI (`/simulator`) | Clears serial logs for one device or all devices |

### 4.2 Supported Remote Command Types (6 Commands)

Validated by `DeviceService.ValidateAndNormalizeCommand` and executed by `ESP32Firmware.ino`, `iot-simulator/Program.cs`, and `HardwareSimulatorService.cs`:

| `CommandType` | Allowed `CommandValue` | Execution Semantics |
|---|---|---|
| `led` | `on`, `off`, `1`, `0` | Normalized to `"on"` / `"off"`; drives `GPIO 2` (`STATUS_LED_PIN`) and triggers immediate telemetry sync |
| `pump` | `on`, `off`, `1`, `0` | Normalized to `"on"` / `"off"`; manual override for `GPIO 26` (`PUMP_RELAY_PIN`), cancels any active `pump_duration` timer, triggers immediate telemetry sync |
| `pump_duration` | Integer `1–300` (seconds) | Non-blocking `millis()` timer on ESP32 (`pumpDurationMs = sec * 1000`); turns `GPIO 26` `HIGH`, confirms `"Watering started for {sec}s"`, auto-offs & syncs upon completion |
| `sensor_interval` | Integer `1–3600` (seconds) | Dynamically updates `sensorInterval` (`sec * 1000 ms`) at runtime without rebooting |
| `gpio_write` | `<pin>:<0\|1\|on\|off\|high\|low>` (`SAFE_OUTPUT_GPIOS` enforced) | Backend, Simulator, and ESP32 verify `pin` is in `SAFE_OUTPUT_GPIOS` `{2,16,17,18,19,21,22,23,25,26,27}`; updates `currentLedState`/`currentPumpState` & sets `telemetryDirty` if pin is `2` or `26` |
| `restart` | Any (e.g., `"now"`, `"true"`) | Immediately sets `PUMP_RELAY_PIN` `LOW` (safety cutoff), posts `"Executed"` confirmation, waits `3s` (physical) / `2s` (virtual), then reboots |

### 4.3 SignalR Hub Contract (`/hubs/hydroponics`)

- **Client -> Server Hub Methods (`HydroponicsHub`):**
  - `JoinDeviceGroup(string deviceId)` / `LeaveDeviceGroup(string deviceId)`
  - `UpdateSimulatorPins(string deviceId, SimulatorPinPatchDto patch)` -> `SimulatedNodeStateDto?`
  - `TriggerSimulatorSample(string deviceId)` -> `SimulatedNodeStateDto?`
- **Server -> Client Broadcast Events (`RealtimeBroadcaster`):**
  - `TelemetryReceived(SensorData)`
  - `DeviceUpdated(Device)` / `DeviceDeleted({ deviceId })`
  - `CommandUpdated(DeviceCommand)`
  - `AlertCreated(AlertLog)` / `AlertUpdated(AlertLog)` / `AlertsCleared()`
  - `StatsUpdated(SystemStatsDto)`
  - `SettingsUpdated(SystemSettings)`
  - `SchedulesUpdated(AutomationSchedule[])`
  - `CircuitUpdated(CircuitLayoutDto)`
  - `SimulatorNodeUpdated(SimulatedNodeStateDto)` / `SimulatorSerialLog(SimulatorSerialLogDto)`

---

## 5. SQL Server Database Schema (8 Entities)

All `DateTime` and `DateTime?` properties across all 8 entities are enforced to `DateTimeKind.Utc` via EF Core `ValueConverter`s in `IoTDbContext.OnModelCreating` so `System.Text.Json` always emits ISO-8601 UTC strings ending in `Z`.

```mermaid
erDiagram
    DEVICES ||--o{ SENSOR_DATA : "has readings (FK DeviceId)"
    DEVICES ||--o{ DEVICE_COMMANDS : "receives commands (FK DeviceId)"
    DEVICES ||--o| CIRCUIT_LAYOUTS : "optional layout (Unique DeviceId)"
    DEVICES ||--o{ ALERT_LOGS : "raises alerts (logical DeviceId)"
    DEVICES ||--o{ AUTOMATION_SCHEDULES : "targeted by (TargetDevice)"

    DEVICES {
        int Id PK
        nvarchar DeviceId UK
        nvarchar Name
        nvarchar System
        bit IsOnline
        bit IsSimulated
        nvarchar IpAddress
        nvarchar MacAddress
        nvarchar FirmwareVersion
        nvarchar ActiveSensors
        datetime2 LastSeen
        datetime2 CreatedAt
    }

    SENSOR_DATA {
        int Id PK
        nvarchar DeviceId FK
        real SensorValue
        real Temperature
        real Ph
        real Tds
        real WaterLevel
        real DissolvedOxygen
        real AmbientTemp
        real Humidity
        nvarchar LedState
        nvarchar PumpState
        nvarchar ActiveSensors
        datetime2 Timestamp
        datetime2 ReceivedAt
    }

    DEVICE_COMMANDS {
        int Id PK
        nvarchar DeviceId FK
        nvarchar CommandType
        nvarchar CommandValue
        nvarchar Status
        datetime2 CreatedAt
        datetime2 ExecutedAt
        nvarchar Response
    }

    SYSTEM_SETTINGS {
        int Id PK
        nvarchar BackendUrl
        bit UseMock
        real CalibrationPhOffset
        real CalibrationTdsFactor
        real PhMin
        real PhMax
        real TdsMin
        real TdsMax
        real TempMin
        real TempMax
        real WaterLevelMin
        real HumidityMin
        real HumidityMax
    }

    AUTOMATION_SCHEDULES {
        nvarchar Id PK
        nvarchar Name
        nvarchar Description
        nvarchar Type
        nvarchar TimeStart
        nvarchar TimeEnd
        int Duration
        bit Active
        nvarchar TargetDevice
    }

    ALERT_LOGS {
        nvarchar Id PK
        nvarchar DeviceId
        nvarchar DeviceName
        nvarchar Severity
        nvarchar Message
        datetime2 Timestamp
        bit Resolved
        datetime2 ResolvedAt
        nvarchar SensorType
        real Value
    }

    GROWTH_OBSERVATIONS {
        nvarchar Id PK
        nvarchar Date
        nvarchar PlantName
        nvarchar Stage
        float HeightCm
        nvarchar Health
        nvarchar Notes
        datetime2 CreatedAt
    }

    CIRCUIT_LAYOUTS {
        int Id PK
        nvarchar DeviceId UK
        nvarchar ComponentsJson
        nvarchar WiresJson
        datetime2 UpdatedAt
    }
```

### Composite & Unique Indexes (`IoTDbContext`)

- `Devices`: Unique index on `(DeviceId)` (principal key for `SensorData` and `DeviceCommands`)
- `SensorData`: Composite index on `(DeviceId, Timestamp)` for fast time-window history and latest-reading queries
- `DeviceCommands`: Composite index on `(DeviceId, Status, CreatedAt)` for low-latency pending/retry command polling
- `AlertLogs`: Composite index on `(Resolved, Timestamp)` for open-alert KPI aggregation and dashboard feeds
- `CircuitLayouts`: Unique index on `(DeviceId)` for per-device breadboard schematic persistence
