# HydroFlow v2.0 — System Architecture Deep Dive

This document provides the staff-level architectural walkthrough of the **implemented HydroFlow v2.0 platform** across edge firmware, ASP.NET Core 10 services, SQL Server persistence, SignalR real-time streaming, and the Next.js 16 / React 19 client state engine.

---

## 1. End-to-End Real-Time System Topology

```mermaid
flowchart TD
    subgraph EdgeLayer["Edge & Simulation Sources"]
        ESP["Physical ESP32 Node (ESP32Firmware.ino v2.0.0)"]
        CLI["C# CLI Simulator (iot-simulator net10.0)"]
        SIMSVC["HardwareSimulatorService (In-Process 1s PeriodicTimer)"]
    end

    subgraph BackendLayer["ASP.NET Core 10 Host (Port 5119)"]
        HWCTRL["HardwareController (/api/sensor-data, /api/commands)"]
        APICTRL["REST Controllers (Device, Telemetry, Alerts, Schedules, Settings, Stats, Growth, Circuit, Simulator)"]
        DEVSVC["DeviceService (Calibration, Alert Eval, Command Claim & Retry)"]
        HUB["HydroponicsHub & RealtimeBroadcaster (/hubs/hydroponics)"]
        WATCH["DeviceWatchdogService (5s Timer / 15s Offline Cutoff)"]
        SCHED["ScheduleAutomationService (15s Timer / Minute Window)"]
    end

    subgraph DataLayer["Persistence (SQL Server / LocalDB)"]
        DB[("IoTDbContext (EF Core 10 + UTC ValueConverters)")]
    end

    subgraph FrontendLayer["Next.js 16 / React 19 Console (Port 3000)"]
        RT["RealtimeProvider (SignalR + 10s Disconnected Fallback)"]
        PAGES["App Router Views (/, /devices, /sensors, /controls, /schedules, /alerts, /analytics, /growth, /circuit, /simulator, /settings)"]
    end

    ESP -- "HTTP/1.1 Keep-Alive POST & Staggered GET" --> HWCTRL
    CLI -- "FormUrlEncoded POST & GET" --> HWCTRL
    SIMSVC -- "Scoped IDeviceService Calls" --> DEVSVC

    HWCTRL --> DEVSVC
    APICTRL --> DEVSVC
    APICTRL --> SIMSVC
    WATCH --> DEVSVC
    SCHED --> DEVSVC

    DEVSVC --> DB
    APICTRL --> DB

    DEVSVC --> HUB
    WATCH --> HUB
    SIMSVC --> HUB
    APICTRL --> HUB

    HUB -- "WebSocket / SignalR Push" --> RT
    RT -- "Hub Invocations (UpdateSimulatorPins, TriggerSimulatorSample)" --> HUB
    PAGES -- "REST Commands & Queries" --> APICTRL
    RT --> PAGES
```

---

## 2. Low-Latency ESP32 & Virtual Simulator SignalR Data Flow

The following sequence diagram traces both **physical/CLI HTTP ingestion** (`POST /api/sensor-data`) and **interactive browser simulator updates** (`UpdateSimulatorPins` over SignalR) through calibration, alert evaluation, database persistence, and live UI updates:

```mermaid
sequenceDiagram
    autonumber
    participant Edge as ESP32 / CLI Simulator
    participant SimUI as Next.js /simulator UI
    participant Hub as HydroponicsHub
    participant Ctrl as HardwareController
    participant SimSvc as HardwareSimulatorService
    participant DevSvc as DeviceService
    participant DB as SQL Server IoTDbContext
    participant Dash as Next.js RealtimeProvider

    alt Physical ESP32 or CLI Telemetry Cycle (every 2s)
        Edge->>Ctrl: POST /api/sensor-data (form-urlencoded + active_sensors)
        Ctrl->>DevSvc: RecordSensorDataAsync(dto, callerIp, isSimulated=false)
    else Interactive Browser Pin Adjustment
        SimUI->>Hub: Invoke UpdateSimulatorPins(deviceId, patch)
        Hub->>SimSvc: UpdateNodePinsAsync(deviceId, patch)
        SimSvc->>DevSvc: RecordSensorDataAsync(dto, 127.0.0.1, isSimulated=true)
    end

    DevSvc->>DB: Load SystemSettings (AsNoTracking)
    Note over DevSvc: Apply CalibrationPhOffset and CalibrationTdsFactor if channel active
    DevSvc->>DB: Upsert Device (IsOnline=true, LastSeen=UTC) and Add SensorData
    DevSvc->>DevSvc: EvaluateThresholdsAndAlertsAsync() + auto-resolve connection alerts
    DevSvc->>DevSvc: ClaimAndRetryCommandsAsync() (Pending to Sent, Sent >20s retry up to 3x)
    DevSvc->>DB: SaveChangesAsync() (UTC DateTime ValueConverters)

    DevSvc->>Hub: Broadcast TelemetryReceived and DeviceUpdated
    opt Alerts Created or Resolved
        DevSvc->>Hub: Broadcast AlertCreated / AlertUpdated
    end
    opt Commands Claimed or Failed
        DevSvc->>Hub: Broadcast CommandUpdated
    end
    DevSvc->>Hub: Broadcast StatsUpdated(SystemStatsDto)

    Hub-->>Dash: Push SignalR events to connected browsers
    DevSvc-->>Ctrl: Return pending/retry DeviceCommand[]
    Ctrl-->>Edge: 200 OK JSON DeviceCommand[] (inline command delivery)
```

---

## 3. Device Command Lifecycle & Retry State Machine

Commands enter the `DeviceCommands` table via `POST /api/devices/{deviceId}/commands` or `ScheduleAutomationService` and transition deterministically across four persisted statuses (`Pending`, `Sent`, `Executed`, `Failed`):

```mermaid
stateDiagram-v2
    [*] --> Pending : QueueCommandAsync() validates and inserts
    Pending --> Sent : Claimed by POST /api/sensor-data or GET /api/commands (Attempts = 1)
    Pending --> Failed : DELETE /api/commands/queue (Cleared by operator)

    Sent --> Sent : No confirmation after 20s AND Attempts < 3 (Re-delivered inline, Attempts++)
    Sent --> Executed : POST /api/command-confirmation (status != Failed)
    Sent --> Failed : POST /api/command-confirmation (status == Failed)
    Sent --> Failed : No confirmation after 20s AND Attempts >= 3 (Timeout)
    Sent --> Failed : DELETE /api/commands/queue (Cleared by operator)

    Executed --> [*]
    Failed --> [*]
```

### Command Delivery & Simulator Fast-Path

- **Browser:** The command POST response is merged into the live command state. SignalR command events update it thereafter, without a full dashboard refresh after each command. A late POST response does not overwrite an event that arrived first. When SignalR is unavailable, the dashboard refreshes periodically and retries the connection.
- **Physical Nodes over WebSocket:** `/ws/device` pushes queued commands instantly and carries telemetry and acks (see `docs/PERFORMANCE.md`). Optional `X-Device-Key` authentication via `DeviceAuth` settings.
- **Physical & CLI Nodes (HTTP fallback):** Receive commands either inline in the `200 OK` body of `POST /api/sensor-data` (fastest path, every `2s`) or via staggered `GET /api/commands?device_id={id}` (`1000 ms` mid-cycle offset when `sensorInterval <= 2500 ms`).
- **Virtual Simulator Nodes:** `DeviceService.QueueCommandAsync` calls `IHardwareSimulatorService.NotifyCommandQueuedAsync(cmd.DeviceId)`. `HardwareSimulatorService` triggers `Task.Run(() => PollAndExecuteCommandsAsync(...))` immediately so operator clicks in `/controls` reflect on the virtual ESP32 pins in milliseconds without blocking the caller's HTTP POST.
- **Broadcast `"all"` Target:** Passing `deviceId = "all"` to `POST /api/devices/all/commands` fans out individual `Pending` commands to every `Device` where `IsOnline == true`.

---

## 4. Database Schema & Composite Indexes

```mermaid
erDiagram
    DEVICES ||--o{ SENSOR_DATA : "1:N (PrincipalKey DeviceId)"
    DEVICES ||--o{ DEVICE_COMMANDS : "1:N (PrincipalKey DeviceId)"
    DEVICES ||--o| CIRCUIT_LAYOUTS : "1:0..1 (Unique DeviceId)"

    DEVICES {
        int Id PK
        nvarchar DeviceId UK "MaxLength 128"
        nvarchar Name "MaxLength 200"
        nvarchar System "MaxLength 64 (NFT/DWC/etc)"
        bit IsOnline
        bit IsSimulated
        nvarchar IpAddress "MaxLength 64"
        nvarchar MacAddress "MaxLength 64"
        nvarchar FirmwareVersion "MaxLength 64"
        nvarchar ActiveSensors "MaxLength 256"
        datetime2 LastSeen "UTC"
        datetime2 CreatedAt "UTC"
    }

    SENSOR_DATA {
        int Id PK
        nvarchar DeviceId FK "IX(DeviceId, Timestamp)"
        real SensorValue "Mapped to moisture"
        real Temperature "Water Temp C"
        real Ph
        real Tds
        real WaterLevel
        real DissolvedOxygen
        real AmbientTemp
        real Humidity
        nvarchar LedState "MaxLength 16"
        nvarchar PumpState "MaxLength 16"
        nvarchar ActiveSensors "MaxLength 256"
        datetime2 Timestamp "UTC"
        datetime2 ReceivedAt "UTC"
    }

    DEVICE_COMMANDS {
        int Id PK
        nvarchar DeviceId FK "IX(DeviceId, Status, CreatedAt)"
        nvarchar CommandType "MaxLength 64"
        nvarchar CommandValue "MaxLength 256"
        nvarchar Status "Pending/Sent/Executed/Failed"
        datetime2 CreatedAt "UTC"
        datetime2 ExecutedAt "UTC nullable"
        nvarchar Response "MaxLength 512"
    }

    ALERT_LOGS {
        nvarchar Id PK "MaxLength 128"
        nvarchar DeviceId "MaxLength 128"
        nvarchar DeviceName "MaxLength 200"
        nvarchar Severity "critical/warning/info"
        nvarchar Message "MaxLength 512"
        datetime2 Timestamp "IX(Resolved, Timestamp)"
        bit Resolved
        datetime2 ResolvedAt "UTC nullable"
        nvarchar SensorType "MaxLength 64"
        real Value "nullable"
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
        nvarchar Id PK "MaxLength 128"
        nvarchar Name "MaxLength 200"
        nvarchar Description "MaxLength 512"
        nvarchar Type "watering/lighting/nutrient"
        nvarchar TimeStart "MaxLength 32 (HH:mm)"
        nvarchar TimeEnd "MaxLength 32 nullable"
        int Duration "minutes nullable"
        bit Active
        nvarchar TargetDevice "MaxLength 128"
    }

    GROWTH_OBSERVATIONS {
        nvarchar Id PK "MaxLength 128"
        nvarchar Date "YYYY-MM-DD"
        nvarchar PlantName "MaxLength 200"
        nvarchar Stage "Seedling..Harvest"
        float HeightCm "nullable"
        nvarchar Health "Excellent..Poor"
        nvarchar Notes "MaxLength 2000"
        datetime2 CreatedAt "UTC"
    }

    CIRCUIT_LAYOUTS {
        int Id PK
        nvarchar DeviceId UK "MaxLength 128"
        nvarchar ComponentsJson
        nvarchar WiresJson
        datetime2 UpdatedAt "UTC"
    }
```

### Index Design Rationale (`IoTDbContext.cs`)

1. **`Devices(DeviceId)` (`UNIQUE`)**: Enables fast `FirstOrDefaultAsync` lookups during `2s` telemetry ingestion and acts as the EF Core principal key for `SensorData` and `DeviceCommands`.
2. **`SensorData(DeviceId, Timestamp)`**: Covers both `OrderByDescending(s => s.Timestamp).FirstOrDefault()` in `ComputeStatsAsync`/`TelemetryController.GetLatest` and time-range slicing (`Where(s => s.DeviceId == id && s.Timestamp >= cutoff)`) in `TelemetryController.GetHistory`.
3. **`DeviceCommands(DeviceId, Status, CreatedAt)`**: Eliminates table scans on every `POST /api/sensor-data` and `GET /api/commands` call when scanning for `Pending` or `Sent` retries.
4. **`AlertLogs(Resolved, Timestamp)`**: Accelerates `ComputeStatsAsync` open-alert queries (`!a.Resolved`) and chronological alert feed sorting.
5. **`CircuitLayouts(DeviceId)` (`UNIQUE`)**: Ensures 1:1 per-node schematic storage in `/circuit`.

---

## 5. Backend Service Architecture & Responsibilities

### 5.1 `DeviceService` (`iot-backend/Services/DeviceService.cs`)

Scoped per HTTP request / background scope, `DeviceService` is the central domain orchestrator:

- **Idempotent Auto-Registration (`EnsureDeviceExistsAsync`):** Creates a `Device` row on the first telemetry packet from any unknown `device_id`, catching `DbUpdateException` races cleanly by detaching and re-fetching. Note that `QueueCommandAsync` calls `EnsureDeviceExistsAsync(targetId, markOnline: false)` so queueing a command for an offline device never falsely flips it online.
- **Server-Side Sensor Calibration (`RecordSensorDataAsync`):** Loads `SystemSettings` (`AsNoTracking`) and applies `CalibrationPhOffset` (clamped `0..14`) and `CalibrationTdsFactor` (`>= 0`) **only** when the corresponding channel (`"ph"`, `"tds"`) is enabled in `active_sensors`.
- **Stateful Threshold Alerting (`EvaluateThresholdsAndAlertsAsync`):**
  - Automatically resolves any open `connection` alerts as soon as fresh telemetry arrives.
  - Evaluates `ph`, `tds`, `temperature` (`waterTemp`), `waterLevel`, `humidity`, and `dissolvedOxygen` (`< 5.0` warning, `< 4.0` critical) only for active sensors.
  - Deduplicates open alerts per `(DeviceId, SensorType)` so sustained out-of-bounds readings do not spam `AlertLogs`, and auto-resolves them once telemetry returns within range.
- **In-Memory Delivery Tracker (`CommandDeliveryTracker`):** A static `ConcurrentDictionary<int, (DateTime LastSentAt, int Attempts)>` tracks `Sent` commands across `20s` retry intervals up to `3` attempts before transitioning to `Failed`.

### 5.2 `HardwareSimulatorService` (`iot-backend/Services/HardwareSimulatorService.cs`)

Registered as a singleton `IHardwareSimulatorService` **and** `IHostedService` in `Program.cs`:

- **Seeds `ESP32_SIM_001`** (`"ESP32 Virtual Lab Node"`) at startup with all 8 channels active (`IsRunning = true`, `ClosedLoopPhysics = true`, `SensorIntervalMs = 2000`).
- **1-Second `PeriodicTimer` Tick (`TickNodeAsync`):**
  - Thread-safe per-node `SemaphoreSlim Gate` protects mutations.
  - Counts down `PumpRemainingSeconds` for `pump_duration` commands and emits `[PUMP] Non-blocking duration cycle completed. Relay turned OFF.` when hitting `0`.
  - Executes `ApplyClosedLoopPhysics` (subtle random-walk drift plus physical coupling: LED ON warms ambient temp & lowers humidity; Pump ON raises DO & root moisture while draining water level).
  - Pushes telemetry via a scoped `IDeviceService.RecordSensorDataAsync(..., isSimulated: true)` when `SensorIntervalMs` elapses or a pump cycle completes.
  - Broadcasts `SimulatorNodeUpdated` every tick so pin voltages (`0–3.3V`) and 12-bit ADC values (`0–4095`) stay live in `/simulator`.
- **Inverse Gravity TDS Voltage Solver (`ComputeGravityTdsVoltage`):** Runs a 32-iteration monotonic bisection to invert the DFRobot Gravity cubic polynomial (`133.42 V³ - 255.86 V² + 857.39 V`) with `0.02 * (T - 25)` temperature compensation so the virtual `GPIO 32` pin reports realistic millivolts matching `ESP32Firmware.ino`.

### 5.3 `DeviceWatchdogService` (`iot-backend/Services/DeviceWatchdogService.cs`)

- Runs on a `5s` `PeriodicTimer`.
- Queries `Devices` where `IsOnline && !IsSimulated && LastSeen < cutoff` (`DeviceWatchdog:OfflineTimeoutSeconds`, default `15s`, minimum clamp `5s`).
- Excludes `IsSimulated` nodes because `HardwareSimulatorService` manages their lifecycle explicitly (e.g., `/stop` calls `SetDeviceOfflineAsync` immediately).
- Marks stale physical nodes offline, creates a `critical` `connection` alert if none is open, and broadcasts `DeviceUpdated`, `AlertCreated`, and `StatsUpdated`.

### 5.4 `ScheduleAutomationService` (`iot-backend/Services/ScheduleAutomationService.cs`)

- Runs on a `15s` `PeriodicTimer` and reads active `AutomationSchedules`.
- Uses `_lastTriggeredMinute` (`ConcurrentDictionary<string, string>`) keyed by `"{schedule.Id}:start"` and `"{schedule.Id}:end"` against `DateTime.Now.ToString("yyyy-MM-dd HH:mm")` to guarantee **at-most-once** execution per minute window.
- Lighting schedules dispatch `led = on` / `led = off`.
- Watering/nutrient schedules dispatch `pump_duration` when `durationSeconds <= 300`; for schedules exceeding the `300s` firmware safety cap, it dispatches `pump = on` and schedules an asynchronous `Task.Delay` shutoff (`pump = off`) via a fresh `IServiceScopeFactory` scope.

---

## 6. Frontend Real-Time State & UTC Serialization Guarantees

### 6.1 `RealtimeProvider` (`iot-frontend/src/lib/realtime.tsx`)

- **Hydration-Safe Initialization:** Defers reading `localStorage` (`hf_settings`) until client mount (`mounted = true`) to prevent React 19 / Next.js 16 SSR hydration mismatches.
- **Single-Connection Hub Lifecycle:** Builds a `@microsoft/signalr` `HubConnection` to `${backendUrl}/hubs/hydroponics` with `withAutomaticReconnect([0, 1000, 2000, 5000])`.
- **Zero Polling Storm:** When `connectionStatus === "connected"`, **zero** REST polling timers run; state updates arrive exclusively over SignalR (`TelemetryReceived`, `DeviceUpdated`, `CommandUpdated`, `AlertCreated`, `AlertUpdated`, `AlertsCleared`, `SettingsUpdated`, `SchedulesUpdated`, `SimulatorNodeUpdated`, `SimulatorSerialLog`).
- **Auto-Recovery & Fallback:**
  - `onreconnected` triggers `refreshAll()` (deduplicated via `refreshInFlightRef`) to reconcile any events missed during disconnect.
  - When `TelemetryReceived` arrives for an unknown auto-registered `deviceId`, `refreshAll()` is triggered automatically.
  - Only when `connectionStatus === "disconnected"` (and `!useMock`) does a `10s` fallback `refreshAll()` timer activate.
- **Bounded Memory:** Keeps at most `120` `SensorReading` items per device (`MAX_READINGS_PER_DEVICE`) and `250` `SimulatorSerialLog` lines (`MAX_SERIAL_LOGS`).

### 6.2 UTC ISO-8601 & Cycle-Safe JSON Serialization

1. **EF Core UTC `ValueConverter` (`IoTDbContext.cs`):** SQL Server `datetime2` does not store timezone offsets. Reading rows back yields `DateTimeKind.Unspecified`, which `System.Text.Json` would serialize without a `Z` suffix—causing browsers in non-UTC timezones (e.g., IST `UTC+5:30`) to misparse timestamps as local time. Applying `utcConverter` and `nullableUtcConverter` across every `DateTime` / `DateTime?` property in `OnModelCreating` guarantees `DateTimeKind.Utc` on materialization so all API and SignalR JSON payloads emit strict UTC ISO-8601 (`...Z`).
2. **Cycle Prevention (`Program.cs`):** Both `AddControllers().AddJsonOptions(...)` and `AddSignalR().AddJsonProtocol(...)` configure `ReferenceHandler.IgnoreCycles`, paired with `[JsonIgnore]` on back-references (`SensorData.Device`, `DeviceCommand.Device`) and `.AsSplitQuery()` in `DeviceService`.
