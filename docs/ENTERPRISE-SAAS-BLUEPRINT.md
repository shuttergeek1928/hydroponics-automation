# HydroFlow Enterprise Public SaaS Blueprint (Target Roadmap)

> **Status Disclaimer:** Everything in this document describes the **Enterprise Public Multi-Tenant SaaS Roadmap**—a forward-looking evolution beyond the implemented **v2.0 Single-Site / LAN Platform** (`ESP32Firmware.ino`, `iot-backend` SQL Server + SignalR, `iot-frontend`). None of the MQTT mTLS, PostgreSQL RLS, TimescaleDB, or multi-tenant billing components below exist in the v2.0 codebase today.

---

## 1. Gap Analysis: Implemented v2.0 vs. Enterprise SaaS Target

| Dimension | Implemented v2.0 (Current Repo) | Enterprise Public SaaS Target |
|---|---|---|
| **Tenancy & Auth** | Single-site LAN deployment; open CORS, no auth/RBAC | Multi-tenant OIDC / JWT + Row-Level Security (`tenant_id`), RBAC (`Owner`, `Agronomist`, `Operator`, `Viewer`) |
| **Edge Hardware & Transport** | ESP32 Wrover/DevKitC over LAN HTTP/1.1 (`POST /api/sensor-data`) | ESP32-S3 (FreeRTOS dual-core) over **MQTT v5 mTLS (Port `8883`)** with X.509 device certificates & offline SPIFFS/LittleFS ring buffer |
| **Database & Time-Series** | SQL Server / LocalDB (`SensorData` table with composite index) | **PostgreSQL 16 (RLS)** for relational domain + **TimescaleDB Hypertables** (7-day chunks, continuous aggregates, 90-day compression) |
| **Real-Time Scale-Out** | Single-node SignalR `/hubs/hydroponics` (`Clients.All`) | Horizontally scaled `.NET 10` API + **Redis Backplane** with tenant/farm/zone SignalR groups |
| **Dosing & Climate Control** | Single `GPIO 26` pump relay (`pump`, `pump_duration`) + `GPIO 2` LED | Autonomous edge PID / dead-band dosing across **Tank A, Tank B, pH Down, pH Up**, `300s` mixing lockout, and VPD pad-and-fan relays |
| **Firmware Updates & Calibration** | Manual USB Arduino IDE flash; single-offset `SystemSettings` | Cryptographically signed **A/B Canary OTA (`esp_https_ota`)** with automatic rollback + **2/3-point Nernst probe calibration wizards** |

---

## 2. Cloud-to-Edge SaaS Architecture

```mermaid
flowchart TD
    subgraph EdgeFarm["Polyhouse & Farm Edge Layer"]
        S3["ESP32-S3 Edge Controller (FreeRTOS Dual-Core + NVS Twin)"]
        RING[("Flash Ring Buffer (72h Offline Telemetry + Dose Ledger)")]
        PUMPS["Multi-Part Peristaltic Array (Tank A, Tank B, pH Down, Main Pump)"]
        CLIM["Polyhouse Climate Actuators (Pad-Fan, HAF, Roof Vent, Shade Net)"]
        S3 <--> RING
        S3 --> PUMPS
        S3 --> CLIM
    end

    subgraph CloudIngress["Cloud IoT Ingress & Workers"]
        EMQX["EMQX Enterprise MQTT v5 Cluster (mTLS Port 8883)"]
        INGEST[".NET 10 Ingestion Worker (Schema Validation, Calibration, Deduplication)"]
        RECIPE[".NET 10 Recipe & Agronomy Engine (VPD, P1/P2/P3, Stage Transitions)"]
        ALERTW[".NET 10 Alert & Escalation Worker (SMS, WhatsApp, Webhook, PagerDuty)"]
        OTA["Signed OTA Artifact CDN (Ed25519 Manifest + esp_https_ota)"]
    end

    subgraph CloudData["Multi-Tenant Data Plane"]
        PG[("PostgreSQL 16 + RLS (Tenants, Farms, Zones, Calibrations, Audit Log)")]
        TS[("TimescaleDB Hypertables (Telemetry 2s Raw + 5m/1h Aggregates)")]
        REDIS[("Redis Cluster (SignalR Backplane, Shadow Twin Cache, Rate Limits)")]
    end

    subgraph CloudUI["Client Applications"]
        API[".NET 10 Public REST & SignalR API (OIDC + RBAC)"]
        WEB["Next.js Multi-Tenant SaaS Console (/recipes, Fleet Health, Billing)"]
        PWA["Mobile Field PWA (QR Provisioning, Calibration Wizard, Offline Notes)"]
    end

    S3 -- "MQTT v5 mTLS QoS 1 (Telemetry & Replay)" --> EMQX
    EMQX -- "Shadow Twin Delta & Signed OTA Triggers" --> S3
    S3 -- "HTTPS Range Fetch" --> OTA

    EMQX --> INGEST
    INGEST --> TS
    INGEST --> REDIS
    INGEST --> RECIPE
    INGEST --> ALERTW

    RECIPE --> PG
    RECIPE -- "Publish Desired Twin" --> EMQX
    API <--> PG
    API <--> TS
    API <--> REDIS
    WEB <--> API
    PWA <--> API
```

---

## 3. Multi-Tenant Spatial & Agronomic Data Model

```mermaid
erDiagram
    TENANT ||--o{ FARM : "owns"
    FARM ||--o{ POLYHOUSE_ZONE : "contains"
    POLYHOUSE_ZONE ||--o{ FERTIGATION_LOOP : "operates"
    FERTIGATION_LOOP ||--o{ GROW_CHANNEL_ROW : "feeds"
    FERTIGATION_LOOP ||--o{ EDGE_NODE : "controlled by"
    FERTIGATION_LOOP ||--o{ HARVEST_BATCH : "tracks crop"
    EDGE_NODE ||--o{ PROBE_CALIBRATION : "stores 2/3-pt curve"
    EDGE_NODE ||--o{ TELEMETRY_HYPERTABLE : "emits time-series"

    TENANT {
        uuid TenantId PK
        text Slug UK
        text PlanTier "Starter/Pro/Enterprise"
        text BillingStatus
        timestamptz CreatedAt
    }

    FARM {
        uuid FarmId PK
        uuid TenantId FK
        text Name
        text Timezone "IANA e.g. Asia/Kolkata"
        float Latitude
        float Longitude
    }

    POLYHOUSE_ZONE {
        uuid ZoneId PK
        uuid FarmId FK
        text Name
        text StructureType "NaturallyVentilated/FanPad/Indoor"
        float AreaSqMeters
        float TargetVpdKpa
    }

    FERTIGATION_LOOP {
        uuid LoopId PK
        uuid ZoneId FK
        text SystemType "NFT/DWC/DUTCH_BUCKET/DRIP/AEROPONICS"
        float ReservoirLiters
        uuid ActiveRecipeId FK
    }

    GROW_CHANNEL_ROW {
        uuid RowId PK
        uuid LoopId FK
        text Label
        int PlantSites
        float SlopePercent
    }

    EDGE_NODE {
        uuid NodeId PK
        uuid LoopId FK
        text HardwareUid UK "X.509 CN / MAC"
        text FirmwareVersion
        text OtaChannel "canary/stable"
        jsonb DesiredTwin
        jsonb ReportedTwin
    }

    PROBE_CALIBRATION {
        uuid CalibrationId PK
        uuid NodeId FK
        text ProbeType "pH/EC/DO"
        jsonb ReferencePoints "pH 4.01, 7.00, 10.01 / EC 1413 uS"
        float SlopeMvPerUnit
        float OffsetMv
        timestamptz CalibratedAt
    }

    TELEMETRY_HYPERTABLE {
        timestamptz Time PK
        uuid TenantId
        uuid NodeId PK
        float Ph
        float EcMsCm
        float WaterTempC
        float DoMgL
        float VpdKpa
        jsonb ActuatorMask
    }

    HARVEST_BATCH {
        uuid BatchId PK
        uuid LoopId FK
        text Cultivar
        text GrowthStage
        date TransplantDate
        date ExpectedHarvestDate
        float HarvestedKg
    }
```

---

## 4. Offline-Resilient Multi-Part Peristaltic Dosing & Mixing Dead-Time

When operating commercial reservoirs, the ESP32-S3 edge node must enforce safety lockouts locally—even if WAN connectivity drops—so `Tank A` (Calcium Nitrate), `Tank B` (Sulfates/Phosphates), and `pH Down` (Phosphoric/Nitric Acid) never mix simultaneously in concentrated form and never overdose before mixing completes:

```mermaid
sequenceDiagram
    autonumber
    participant Cloud as Cloud Recipe Engine & EMQX
    participant Edge as ESP32-S3 Edge Controller
    participant Flash as Local NVS & Flash Ring Buffer
    participant Mixer as Mixing Pump & Reservoir Probes
    participant Doser as Peristaltic Pumps A/B/pH-

    Cloud->>Edge: MQTT Shadow Twin (Target EC=2.2 mS/cm, pH=5.8, MixDeadTime=300s)
    Edge->>Flash: Persist Desired Twin to NVS (survives brownout/reboot)

    Note over Edge,Mixer: WAN fiber/4G outage occurs — Edge runs autonomously
    Edge->>Mixer: Read EC=1.85 mS/cm (<2.2), pH=6.4 (>5.8), WaterLevel=82%

    Edge->>Doser: Pulse Tank A (Calcium Nitrate) 8s (24 mL)
    Edge->>Mixer: Start 300s Mixing Dead-Time Lockout (A/B/pH- inhibited)
    Note over Edge: Wait 150s inter-part dispersion before Tank B
    Edge->>Doser: Pulse Tank B (Sulfates/Micros) 8s (24 mL)
    Edge->>Mixer: Reset 300s Mixing Dead-Time Lockout

    Mixer-->>Edge: After 300s, EC=2.18 mS/cm (nominal), pH=6.3
    Edge->>Doser: Pulse pH Down 3s (9 mL, Daily Acid Cap Checked)
    Edge->>Flash: Append Telemetry + Dose Audit Events to Flash Ring Buffer

    Note over Cloud,Edge: WAN Restored — mTLS MQTT Session Resumes
    Edge->>Cloud: Replay Buffered Telemetry and Dose Ledger (QoS 1, Idempotent SeqID)
    Cloud->>Cloud: Insert into TimescaleDB and Reconcile Reported Twin
```

---

## 5. Security, RBAC, Auditability & OTA Governance

### 5.1 Multi-Tenant Security & RBAC Matrix

| Capability | `OrgOwner` | `HeadAgronomist` | `FarmOperator` | `Viewer` |
|---|---|---|---|---|
| Tenant Billing, API Keys & SSO Config | Full | — | — | — |
| Create/Edit Crop Recipes & Stage Targets | Full | Full | — | Read |
| Trigger Manual Pump / Relay Overrides | Full | Full | Full | — |
| Perform 2/3-Point Probe Calibration | Full | Full | Full | — |
| Approve Canary -> Fleet OTA Rollout | Full | — | — | — |
| View Live Telemetry, Alerts & Harvest Logs | Full | Full | Full | Read |

- **Database Isolation:** Every tenant-scoped table enforces PostgreSQL Row-Level Security (`CREATE POLICY tenant_isolation ON ... USING (tenant_id = current_setting('app.current_tenant_id')::uuid)`), populated per request in ASP.NET Core middleware.
- **Immutable Audit Ledger:** Every manual override, threshold edit, recipe stage promotion, and OTA push writes an append-only audit row (`actor_id`, `ip_address`, `before_json`, `after_json`, `timestamp_utc`).

### 5.2 Signed A/B Canary OTA (`esp_https_ota`)

1. CI builds firmware binary + SHA-256 + Ed25519 signature manifest.
2. Canary ring (`5%` of fleet / lab bench nodes) receives MQTT OTA job URL.
3. ESP32-S3 writes to inactive OTA partition (`ota_0` / `ota_1`), verifies Ed25519 signature before setting boot flag.
4. On reboot, firmware must connect to EMQX mTLS **and** publish healthy telemetry within `90s` to call `esp_ota_mark_app_valid_cancel_rollback()`; otherwise the bootloader automatically reverts to the prior known-good partition.

### 5.3 2/3-Point Nernst Probe Calibration Wizards

Replacing v2.0's single linear offset (`CalibrationPhOffset`), the SaaS calibration wizard stores per-probe curves in `PROBE_CALIBRATION`:
- **pH 2/3-Point Nernst Calibration:** Captures stabilized millivolts in `pH 7.00` (zero-point offset) and `pH 4.01` / `pH 10.01` buffers to compute exact slope ($\text{mV}/\text{pH}$ vs. theoretical $-59.16\text{ mV}/\text{pH}$ at $25\,^\circ\text{C}$) and temperature-compensate via the Nernst factor $\frac{2.303 RT}{F}$. Probes below `85%` slope efficiency trigger a preventive probe-replacement alert.
- **EC 2-Point Calibration:** Captures `1413 µS/cm` and `12.88 mS/cm` standards to compute cell constant $K$ across low-EC leafy greens and high-EC fruiting vine recipes.

---

## 6. SaaS Packaging, Tiering & Scalability Targets

| Metric / Feature | Starter (Hobby / Trial) | Pro Polyhouse | Enterprise Multi-Farm |
|---|---|---|---|
| **Active Edge Nodes** | Up to `3` nodes | Up to `25` nodes per farm | Unlimited (`1,000+` fleet) |
| **Telemetry Cadence & Retention** | `10s` cadence / `30 days` raw | `2s` cadence / `1 year` (`90d` raw + aggregates) | `1s–2s` cadence / `5 years` compliance archive |
| **Agronomy Recipes & P1/P2/P3** | 7 built-in profiles | Custom multi-stage + VPD alerts | Custom recipes + ERP/export webhooks |
| **OTA & Audit Trail** | Standard stable channel | Canary rings + 1-year audit | Dedicated VPC/BYOC + 5-year immutable audit |
| **Target Ingestion Scale** | Single region | `10,000 msg/s` sustained | `100,000+ msg/s` via partitioned EMQX + TimescaleDB |
