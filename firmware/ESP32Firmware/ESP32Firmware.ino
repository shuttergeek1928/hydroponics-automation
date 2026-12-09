/*
 * 🌱 HydroFlow — ESP32 Microcontroller Firmware (v2.0.0)
 *
 * Target Hardware: ESP32 (Wrover Kit / DevKitC)
 * Framework: Arduino C++
 *
 * Features:
 *  - Non-blocking execution using millis() timers (no blocking delay() in loop).
 *  - Persistent WiFiClient + HTTP keep-alive (1.5s fail-fast timeouts, TCP_NODELAY).
 *  - Automatic Wi-Fi monitoring & non-blocking WiFi.reconnect().
 *  - Stack-allocated form-urlencoded POST to `/api/sensor-data` with inline
 *    command parsing, active sensor flags, and immediate state-change sync.
 *  - Staggered mid-cycle GET polling to `/api/commands?device_id=...` to avoid
 *    timer collisions with 2s telemetry uploads.
 *  - Non-blocking peristaltic pump execution for `pump_duration` commands
 *    and safe `gpio_write` support for whitelisted output pins.
 *  - Hardware confirmation POST back to `/api/command-confirmation`.
 */

#include <ArduinoJson.h> // Install via Library Manager (Benoit Blanchon v6+)
#include <HTTPClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <WebSocketsClient.h> // Install "WebSockets" by Markus Sattler (Links2004)
#include <ctype.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

#define FIRMWARE_VERSION "2.2.0"

// ==========================================
// NETWORK & CONFIGURATION CONSTANTS
// ==========================================
const char *ssid = "Airtel_HEATHROW";
const char *password = "Airtel@123";
const char *serverURL =
    "https://hydroflow-iot-01-c5caauatftf6hmgh.australiaeast-01.azurewebsites.net/api"; // Local LAN IP, or Azure HTTPS e.g. "https://<your-app>.azurewebsites.net/api"
const char *deviceId = "ESP32_001";    // NFT, DWC, Drip, or Aeroponics System Node

// Persistent WebSocket channel (/ws/device). Commands are pushed by the server instantly and telemetry/acks
// use the same socket. While disconnected the firmware falls back to the HTTP polling path below.
const bool USE_WEBSOCKET = true;
const char *wsHost = "hydroflow-iot-01-c5caauatftf6hmgh.australiaeast-01.azurewebsites.net";
const uint16_t wsPort = 443;          // use 80 + plain WebSocket only on a trusted LAN
const bool wsUseTls = true;
// Must match DeviceAuth:Keys:<deviceId> / DeviceAuth:SharedKey on the server. Keep real keys out of source control.
const char *deviceApiKey = "";
// Optional PEM root CA to verify the server; when null the TLS peer is NOT verified.
const char *wsRootCA = nullptr;

const uint16_t HTTP_TIMEOUT = 1500;  // Fail-fast local HTTP connect & read timeout (ms)
const uint16_t HTTPS_TIMEOUT = 5000; // TLS handshake + read timeout for Azure App Service (ms)

// Persistent TCP clients for HTTP / HTTPS keep-alive reuse
WiFiClient netClient;
WiFiClientSecure secureNetClient;
bool secureClientInitialized = false;
WebSocketsClient wsClient;
bool wsConnected = false;

// Recently executed command ids: the server re-delivers un-acked commands, so repeats must not re-run actuators.
const int RECENT_COMMAND_SLOTS = 8;
int recentCommandIds[RECENT_COMMAND_SLOTS] = {0};
int recentCommandNext = 0;

// ==========================================
// CONNECTED SENSOR FLAGS (set true when physically wired)
// ==========================================
#define ENABLE_PH_SENSOR false
#define ENABLE_TDS_SENSOR true
#define ENABLE_WATER_TEMP_SENSOR false
#define ENABLE_WATER_LEVEL_SENSOR true
#define ENABLE_DO_SENSOR false
#define ENABLE_AMBIENT_TEMP_SENSOR false
#define ENABLE_HUMIDITY_SENSOR false
#define ENABLE_MOISTURE_SENSOR true

// ==========================================
// GPIO PIN CONFIGURATION
// ==========================================
#define STATUS_LED_PIN 2  // Built-in status LED
#define PUMP_RELAY_PIN 26 // Peristaltic pump control relay

// Analog Sensor Channels (ADC1 pins only — ADC2 conflicts with Wi-Fi on ESP32)
#define PIN_PH_PROBE 36    // GPIO 36 (A0 / ADC1_CH0) - Analog pH Probe
#define PIN_TDS_PROBE 32   // GPIO 32 (A4 / ADC1_CH4) - Gravity Analog TDS Sensor
#define PIN_MOISTURE 33    // GPIO 33 (ADC1_CH5) - Root Zone Moisture Probe
#define PIN_WATER_LEVEL 34 // GPIO 34 (A6 / ADC1_CH6) - Water Level Sensor
#define PIN_DO_PROBE 35    // GPIO 35 (A7 / ADC1_CH7) - Dissolved Oxygen Probe

// Whitelisted safe output GPIOs for remote `gpio_write` commands
const int SAFE_OUTPUT_GPIOS[] = {2, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27};
const size_t SAFE_OUTPUT_GPIO_COUNT =
    sizeof(SAFE_OUTPUT_GPIOS) / sizeof(SAFE_OUTPUT_GPIOS[0]);

// Placeholder parameters for calibration
const float ADC_VOLTAGE_REF = 3.3;
const int ADC_RESOLUTION = 4095;

// Water Level Sensor 2-point calibration (GPIO 34, 3.3V powered)
// Measured: 0% dry (0.00V), 100% fully dipped (~1.77V)
const float WATER_LEVEL_DRY_VOLTAGE = 0.00f;
const float WATER_LEVEL_FULL_VOLTAGE = 1.77f;

// Soil Moisture Sensor 2-point calibration (GPIO 33, 3.3V powered, inverted output)
// Measured: 0% dry in air (~3.10V), 100% fully dipped in water (~1.11V)
const float MOISTURE_DRY_VOLTAGE = 3.10f;
const float MOISTURE_WET_VOLTAGE = 1.11f;

// DFRobot Gravity Analog TDS Sensor settings
const int TDS_SAMPLE_COUNT = 30;              // Samples for median filter
const unsigned long TDS_SAMPLE_INTERVAL = 40; // Sampling period (ms)
const float TDS_FACTOR = 0.5;                 // Standard EC-to-TDS factor
const float TDS_K_VALUE = 1.0;                // Calibration factor (adjust with buffer solution)
const float TDS_DEFAULT_TEMP_C = 25.0;        // Reference temp when water temp sensor is disabled

int tdsSampleBuffer[TDS_SAMPLE_COUNT];
int tdsSampleIndex = 0;
int tdsSampleFilled = 0;
unsigned long lastTdsSampleTime = 0;

// ==========================================
// TIME, 3-GEAR ADAPTIVE TELEMETRY & DEADBANDS
// ==========================================
struct SensorSnapshot {
  float moisture;
  float waterTemp;
  float ph;
  float tds;
  float waterLevel;
  float dissolvedOxygen;
  float ambientTemp;
  float humidity;
};

enum AdaptiveGear {
  GEAR_MANUAL_FIXED = 0,
  GEAR_STEADY_CRUISE = 1,
  GEAR_DELTA_BURST = 2,
  GEAR_PUMP_TURBO = 3,
  GEAR_PUMP_SETTLING = 4
};

const unsigned long LOCAL_SAMPLE_INTERVAL_MS = 1000;      // Always sample local probes every 1s
const unsigned long ADAPTIVE_CRUISE_INTERVAL_MS = 30000;  // Gear 1: 30s steady-state cruise
const unsigned long ADAPTIVE_FAST_INTERVAL_MS = 2000;     // Gear 2 & 3: 2s live telemetry stream
const unsigned long PUMP_SETTLING_TAIL_MS = 25000;        // 25s post-pump mixing/soaking tail at 2s rate
const unsigned long DELTA_BURST_HOLD_MS = 15000;          // Hold 2s stream for 15s after last sensor shift
const unsigned long WS_HEARTBEAT_PING_INTERVAL_MS = 10000;// 10s lightweight WS ping (<15s watchdog)

// Sensor delta deadbands for triggering Gear 2 (Delta Burst)
const float DELTA_PH = 0.03f;
const float DELTA_TDS_PPM = 10.0f;
const float DELTA_WATER_TEMP_C = 0.20f;
const float DELTA_AMBIENT_TEMP_C = 0.30f;
const float DELTA_HUMIDITY_PCT = 1.5f;
const float DELTA_WATER_LEVEL_PCT = 1.0f;
const float DELTA_MOISTURE_PCT = 1.5f;
const float DELTA_DO_MGL = 0.15f;

bool adaptiveTelemetryMode = true;           // Default: 3-gear adaptive (30s cruise / 2s active)
unsigned long manualSensorIntervalMs = 2000; // Used when operator sets a fixed interval > 0
unsigned long lastLocalSampleTime = 0;
unsigned long lastSensorTime = 0;
unsigned long lastWsActivityTime = 0;

bool hasLastSentSnapshot = false;
SensorSnapshot latestSnapshot = {0, 0, 0, 0, 0, 0, 0, 0};
SensorSnapshot lastSentSnapshot = {0, 0, 0, 0, 0, 0, 0, 0};

bool pumpSettlingActive = false;
unsigned long pumpStoppedAtMs = 0;
bool deltaBurstActive = false;
unsigned long lastDeltaDetectedAtMs = 0;
AdaptiveGear lastLoggedGear = (AdaptiveGear)(-1);

unsigned long lastCommandTime = 0;
const unsigned long commandInterval = 5000; // HTTP fallback command poll interval when interval > 2.5s
bool midCycleCommandChecked = false;

// Pump Duration state variables (non-blocking pump running)
bool isPumpActive = false;
unsigned long pumpStartTime = 0;
unsigned long pumpDurationMs = 0;

// Device state variables
bool currentLedState = false;
bool currentPumpState = false;
bool telemetryDirty = false; // Triggers immediate telemetry upload on actuator state changes
char activeSensors[128] = "";

// ==========================================
// FORWARD DECLARATIONS & HELPERS
// ==========================================
void buildActiveSensorsList();
void urlEncode(const char *src, char *dst, size_t dstSize);
bool beginHttpClient(HTTPClient &http, const char *url);
bool isSafeOutputGpio(int pin);
bool parseStrictInt(const char *str, int &outVal);
SensorSnapshot sampleLocalSensors();
bool exceedsSensorDeadband(const SensorSnapshot &cur, const SensorSnapshot &ref);
unsigned long computeEffectiveIntervalMs(AdaptiveGear *outGear);
void logGearTransitionIfNeeded(AdaptiveGear gear, unsigned long intervalMs);
void setPumpRelayState(bool turnOn);
bool uploadSensorSnapshot(const SensorSnapshot &snap);
void fetchPendingCommands();
void parseAndExecuteCommands(const String &jsonPayload);
void executeCommand(int cmdId, const char *type, const char *value);
void confirmCommandToServer(int cmdId, const char *status, const char *responseMsg);
void setupWebSocket();
void onWebSocketEvent(WStype_t type, uint8_t *payload, size_t length);
bool sendTelemetryOverWebSocket(float moisture, float waterTemp, float ph, float tds, float waterLevel,
                                float dissolvedOxygen, float ambientTemp, float humidity);
bool wasRecentlyExecuted(int cmdId);
void rememberExecuted(int cmdId);
float readFilteredVoltage(uint8_t pin);
float readPhSensor();
void sampleTdsSensor();
float getMedianNum(const int bArray[], int iFilterLen);
float readTdsSensor(float waterTempC);
float readWaterTempSensor();
float readWaterLevelSensor();
float readDissolvedOxygenSensor();
float readAmbientTempSensor();
float readHumiditySensor();
float readMoistureSensor();
void connectWiFi();
void checkWiFiConnection();

// ==========================================
// SETUP FUNCTION
// ==========================================
void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("\n========================================");
  Serial.printf("🌱 HydroFlow Node Booting up (v%s)...\n", FIRMWARE_VERSION);
  Serial.printf("Device Node ID: %s\n", deviceId);
  Serial.println("========================================");

  buildActiveSensorsList();
  Serial.printf("Active Sensors: %s\n",
                activeSensors[0] != '\0' ? activeSensors : "none");

  // Initialize digital outputs in safe OFF state
  pinMode(STATUS_LED_PIN, OUTPUT);
  pinMode(PUMP_RELAY_PIN, OUTPUT);
  digitalWrite(STATUS_LED_PIN, LOW);
  digitalWrite(PUMP_RELAY_PIN,
               LOW); // Assumes active-HIGH relay. Change if active-LOW.

  // Configure only enabled Analog inputs with 11dB attenuation (0-2.6V/3.1V linear range)
  if (ENABLE_PH_SENSOR) {
    pinMode(PIN_PH_PROBE, INPUT);
    analogSetPinAttenuation(PIN_PH_PROBE, ADC_11db);
  }
  if (ENABLE_TDS_SENSOR) {
    pinMode(PIN_TDS_PROBE, INPUT);
    // Set 11dB attenuation on TDS pin to cover Gravity TDS 0-2.3V output range
    analogSetPinAttenuation(PIN_TDS_PROBE, ADC_11db);
  }
  if (ENABLE_WATER_LEVEL_SENSOR) {
    pinMode(PIN_WATER_LEVEL, INPUT);
    analogSetPinAttenuation(PIN_WATER_LEVEL, ADC_11db);
  }
  if (ENABLE_DO_SENSOR) {
    pinMode(PIN_DO_PROBE, INPUT);
    analogSetPinAttenuation(PIN_DO_PROBE, ADC_11db);
  }
  if (ENABLE_MOISTURE_SENSOR) {
    pinMode(PIN_MOISTURE, INPUT);
    analogSetPinAttenuation(PIN_MOISTURE, ADC_11db);
  }

  // Connect to Wi-Fi
  connectWiFi();
  setupWebSocket();
}

// ==========================================
// MAIN POLLING & 3-GEAR ADAPTIVE TELEMETRY LOOP
// ==========================================
void loop() {
  // Ensure network connection remains active
  checkWiFiConnection();
  if (USE_WEBSOCKET)
    wsClient.loop();

  unsigned long currentMillis = millis();

  // 0. Non-blocking Gravity TDS sensor sampling (every 40ms into 30-sample median buffer)
  if (ENABLE_TDS_SENSOR &&
      currentMillis - lastTdsSampleTime >= TDS_SAMPLE_INTERVAL) {
    lastTdsSampleTime = currentMillis;
    sampleTdsSensor();
  }

  // 1. Non-blocking peristaltic pump timer execution (evaluated before telemetry check)
  if (isPumpActive && (currentMillis - pumpStartTime >= pumpDurationMs)) {
    isPumpActive = false;
    setPumpRelayState(false); // Enters 25s post-pump settling tail & marks telemetryDirty
    Serial.println(
        "[PUMP] Non-blocking duration cycle completed. Relay turned OFF (entering 25s settling tail).");
  }

  // Expire settling tail and delta burst windows cleanly (millis()-rollover safe)
  if (pumpSettlingActive &&
      (currentMillis - pumpStoppedAtMs >= PUMP_SETTLING_TAIL_MS)) {
    pumpSettlingActive = false;
  }
  if (deltaBurstActive &&
      (currentMillis - lastDeltaDetectedAtMs >= DELTA_BURST_HOLD_MS)) {
    deltaBurstActive = false;
  }

  // 2. Local 1s probe sampling + 3-Gear Adaptive Network Scheduler
  bool telemetryTriggered = false;
  bool timeToSampleLocal =
      telemetryDirty || !hasLastSentSnapshot ||
      (currentMillis - lastLocalSampleTime >= LOCAL_SAMPLE_INTERVAL_MS);

  if (timeToSampleLocal) {
    lastLocalSampleTime = currentMillis;
    latestSnapshot = sampleLocalSensors();

    if (adaptiveTelemetryMode && hasLastSentSnapshot &&
        exceedsSensorDeadband(latestSnapshot, lastSentSnapshot)) {
      deltaBurstActive = true;
      lastDeltaDetectedAtMs = currentMillis;
    }
  }

  AdaptiveGear activeGear = GEAR_STEADY_CRUISE;
  unsigned long effectiveInterval = computeEffectiveIntervalMs(&activeGear);
  logGearTransitionIfNeeded(activeGear, effectiveInterval);

  if (telemetryDirty || !hasLastSentSnapshot ||
      (currentMillis - lastSensorTime >= effectiveInterval)) {
    if (!timeToSampleLocal) {
      latestSnapshot = sampleLocalSensors();
    }
    telemetryDirty = false;
    midCycleCommandChecked = false;
    if (uploadSensorSnapshot(latestSnapshot)) {
      lastSentSnapshot = latestSnapshot;
      hasLastSentSnapshot = true;
    }
    lastSensorTime = millis();
    telemetryTriggered = true;
  }

  // 3. Lightweight 10s WebSocket heartbeat ping during 30s steady cruise
  if (!telemetryTriggered && wsConnected &&
      (currentMillis - lastWsActivityTime >= WS_HEARTBEAT_PING_INTERVAL_MS)) {
    if (wsClient.sendTXT("{\"type\":\"ping\"}")) {
      lastWsActivityTime = currentMillis;
    }
  }

  // 4. Non-blocking HTTP command fetch fallback when WebSocket is disconnected
  if (!telemetryTriggered && !wsConnected) {
    if (effectiveInterval <= 2500) {
      unsigned long staggerDelay =
          (effectiveInterval <= 1500) ? (effectiveInterval / 2) : 1000;
      if (!midCycleCommandChecked &&
          (currentMillis - lastSensorTime >= staggerDelay)) {
        midCycleCommandChecked = true;
        lastCommandTime = currentMillis;
        fetchPendingCommands();
      }
    } else if (currentMillis - lastCommandTime >= commandInterval) {
      lastCommandTime = currentMillis;
      fetchPendingCommands();
    }
  }
}

// ==========================================
// UTILITY HELPERS
// ==========================================
void buildActiveSensorsList() {
  activeSensors[0] = '\0';
  const char *names[8];
  int count = 0;

  if (ENABLE_PH_SENSOR)
    names[count++] = "ph";
  if (ENABLE_TDS_SENSOR)
    names[count++] = "tds";
  if (ENABLE_WATER_TEMP_SENSOR)
    names[count++] = "temperature";
  if (ENABLE_WATER_LEVEL_SENSOR)
    names[count++] = "waterLevel";
  if (ENABLE_DO_SENSOR)
    names[count++] = "dissolvedOxygen";
  if (ENABLE_AMBIENT_TEMP_SENSOR)
    names[count++] = "ambientTemp";
  if (ENABLE_HUMIDITY_SENSOR)
    names[count++] = "humidity";
  if (ENABLE_MOISTURE_SENSOR)
    names[count++] = "moisture";

  size_t offset = 0;
  for (int i = 0; i < count; i++) {
    int written = snprintf(activeSensors + offset, sizeof(activeSensors) - offset,
                           "%s%s", (i > 0) ? "," : "", names[i]);
    if (written < 0 || (size_t)written >= sizeof(activeSensors) - offset) {
      break;
    }
    offset += (size_t)written;
  }
}

void urlEncode(const char *src, char *dst, size_t dstSize) {
  if (dstSize == 0)
    return;
  static const char hex[] = "0123456789ABCDEF";
  size_t i = 0;
  while (*src && i + 1 < dstSize) {
    unsigned char c = (unsigned char)*src++;
    if (isalnum(c) || c == '-' || c == '_' || c == '.' || c == '~') {
      dst[i++] = (char)c;
    } else if (c == ' ') {
      dst[i++] = '+';
    } else {
      if (i + 3 >= dstSize)
        break;
      dst[i++] = '%';
      dst[i++] = hex[(c >> 4) & 0x0F];
      dst[i++] = hex[c & 0x0F];
    }
  }
  dst[i] = '\0';
}

bool beginHttpClient(HTTPClient &http, const char *url) {
  bool isHttps = (strncasecmp(url, "https://", 8) == 0);
  if (isHttps) {
    if (!secureClientInitialized) {
      // Allows HTTPS to Azure App Service without pinning a rotating leaf cert.
      // For strict TLS pinning, replace setInsecure() with setCACert(AZURE_ROOT_CA).
      secureNetClient.setInsecure();
      secureClientInitialized = true;
    }
    if (!http.begin(secureNetClient, url)) {
      return false;
    }
  } else {
    if (!http.begin(netClient, url)) {
      return false;
    }
  }
  uint16_t timeoutMs = isHttps ? HTTPS_TIMEOUT : HTTP_TIMEOUT;
  if (deviceApiKey[0] != '\0')
    http.addHeader("X-Device-Key", deviceApiKey);
  http.setReuse(true);
  http.setConnectTimeout(timeoutMs);
  http.setTimeout(timeoutMs);
  return true;
}

bool isSafeOutputGpio(int pin) {
  for (size_t i = 0; i < SAFE_OUTPUT_GPIO_COUNT; i++) {
    if (SAFE_OUTPUT_GPIOS[i] == pin) {
      return true;
    }
  }
  return false;
}

bool parseStrictInt(const char *str, int &outVal) {
  if (str == nullptr || *str == '\0')
    return false;
  char *endPtr = nullptr;
  long val = strtol(str, &endPtr, 10);
  if (endPtr == str || *endPtr != '\0')
    return false;
  outVal = (int)val;
  return true;
}

// ==========================================
// 3-GEAR ADAPTIVE SAMPLING & TELEMETRY UPLOAD
// ==========================================
SensorSnapshot sampleLocalSensors() {
  SensorSnapshot s;
  s.waterTemp = ENABLE_WATER_TEMP_SENSOR ? readWaterTempSensor() : 0.0f;
  s.ph = ENABLE_PH_SENSOR ? readPhSensor() : 0.0f;
  float tdsTempC = ENABLE_WATER_TEMP_SENSOR ? s.waterTemp : TDS_DEFAULT_TEMP_C;
  s.tds = ENABLE_TDS_SENSOR ? readTdsSensor(tdsTempC) : 0.0f;
  s.waterLevel = ENABLE_WATER_LEVEL_SENSOR ? readWaterLevelSensor() : 0.0f;
  s.dissolvedOxygen = ENABLE_DO_SENSOR ? readDissolvedOxygenSensor() : 0.0f;
  s.ambientTemp = ENABLE_AMBIENT_TEMP_SENSOR ? readAmbientTempSensor() : 0.0f;
  s.humidity = ENABLE_HUMIDITY_SENSOR ? readHumiditySensor() : 0.0f;
  s.moisture = ENABLE_MOISTURE_SENSOR ? readMoistureSensor() : 0.0f;
  return s;
}

bool exceedsSensorDeadband(const SensorSnapshot &cur,
                           const SensorSnapshot &ref) {
  if (ENABLE_PH_SENSOR && fabsf(cur.ph - ref.ph) >= DELTA_PH)
    return true;
  if (ENABLE_TDS_SENSOR && fabsf(cur.tds - ref.tds) >= DELTA_TDS_PPM)
    return true;
  if (ENABLE_WATER_TEMP_SENSOR &&
      fabsf(cur.waterTemp - ref.waterTemp) >= DELTA_WATER_TEMP_C)
    return true;
  if (ENABLE_WATER_LEVEL_SENSOR &&
      fabsf(cur.waterLevel - ref.waterLevel) >= DELTA_WATER_LEVEL_PCT)
    return true;
  if (ENABLE_MOISTURE_SENSOR &&
      fabsf(cur.moisture - ref.moisture) >= DELTA_MOISTURE_PCT)
    return true;
  if (ENABLE_DO_SENSOR &&
      fabsf(cur.dissolvedOxygen - ref.dissolvedOxygen) >= DELTA_DO_MGL)
    return true;
  if (ENABLE_AMBIENT_TEMP_SENSOR &&
      fabsf(cur.ambientTemp - ref.ambientTemp) >= DELTA_AMBIENT_TEMP_C)
    return true;
  if (ENABLE_HUMIDITY_SENSOR &&
      fabsf(cur.humidity - ref.humidity) >= DELTA_HUMIDITY_PCT)
    return true;
  return false;
}

unsigned long computeEffectiveIntervalMs(AdaptiveGear *outGear) {
  if (!adaptiveTelemetryMode) {
    if (outGear)
      *outGear = GEAR_MANUAL_FIXED;
    return manualSensorIntervalMs;
  }
  if (currentPumpState) {
    if (outGear)
      *outGear = GEAR_PUMP_TURBO;
    return ADAPTIVE_FAST_INTERVAL_MS;
  }
  if (pumpSettlingActive) {
    if (outGear)
      *outGear = GEAR_PUMP_SETTLING;
    return ADAPTIVE_FAST_INTERVAL_MS;
  }
  if (deltaBurstActive) {
    if (outGear)
      *outGear = GEAR_DELTA_BURST;
    return ADAPTIVE_FAST_INTERVAL_MS;
  }
  if (outGear)
    *outGear = GEAR_STEADY_CRUISE;
  return ADAPTIVE_CRUISE_INTERVAL_MS;
}

void logGearTransitionIfNeeded(AdaptiveGear gear, unsigned long intervalMs) {
  if (gear == lastLoggedGear)
    return;
  lastLoggedGear = gear;

  switch (gear) {
  case GEAR_PUMP_TURBO:
    Serial.println("[ADAPTIVE] Gear 3 -> PUMP / DOSING TURBO (2s live stream)");
    break;
  case GEAR_PUMP_SETTLING:
    Serial.println(
        "[ADAPTIVE] Gear 3b -> POST-PUMP SETTLING TAIL (2s stream for 25s)");
    break;
  case GEAR_DELTA_BURST:
    Serial.println(
        "[ADAPTIVE] Gear 2 -> DELTA BURST (sensor shift detected; 2s stream)");
    break;
  case GEAR_STEADY_CRUISE:
    Serial.println(
        "[ADAPTIVE] Gear 1 -> STEADY CRUISE (30s telemetry + 10s WS ping)");
    break;
  case GEAR_MANUAL_FIXED:
    Serial.printf("[ADAPTIVE] Manual fixed override (%lu ms)\n", intervalMs);
    break;
  }
}

void setPumpRelayState(bool turnOn) {
  if (currentPumpState && !turnOn) {
    pumpSettlingActive = true;
    pumpStoppedAtMs = millis();
  } else if (turnOn) {
    pumpSettlingActive = false;
  }
  currentPumpState = turnOn;
  digitalWrite(PUMP_RELAY_PIN, turnOn ? HIGH : LOW);
  telemetryDirty = true;
}

bool uploadSensorSnapshot(const SensorSnapshot &snap) {
  if (WiFi.status() != WL_CONNECTED)
    return false;

  Serial.println("\n[TELEMETRY] Transmitting readings:");
  Serial.printf(" - pH: %.2f%s | TDS: %.1f ppm%s | WaterTemp: %.1f C%s\n",
                snap.ph, ENABLE_PH_SENSOR ? "" : " (off)", snap.tds,
                ENABLE_TDS_SENSOR ? "" : " (off)", snap.waterTemp,
                ENABLE_WATER_TEMP_SENSOR ? "" : " (off)");
  Serial.printf(" - Level: %.1f%%%s | Moisture: %.1f%%%s | DO: %.2f mg/L%s\n",
                snap.waterLevel, ENABLE_WATER_LEVEL_SENSOR ? "" : " (off)",
                snap.moisture, ENABLE_MOISTURE_SENSOR ? "" : " (off)",
                snap.dissolvedOxygen, ENABLE_DO_SENSOR ? "" : " (off)");

  if (wsConnected &&
      sendTelemetryOverWebSocket(snap.moisture, snap.waterTemp, snap.ph,
                                 snap.tds, snap.waterLevel,
                                 snap.dissolvedOxygen, snap.ambientTemp,
                                 snap.humidity)) {
    lastWsActivityTime = millis();
    return true;
  }

  char postUrl[192];
  snprintf(postUrl, sizeof(postUrl), "%s/sensor-data", serverURL);

  HTTPClient http;
  if (!beginHttpClient(http, postUrl)) {
    Serial.println("[ERROR] Failed to initialize HTTP telemetry client");
    return false;
  }
  http.addHeader("Content-Type", "application/x-www-form-urlencoded");

  // Stack-allocated URL-encoded body (zero String heap fragmentation)
  char encodedDeviceId[64];
  urlEncode(deviceId, encodedDeviceId, sizeof(encodedDeviceId));

  char postBody[512];
  int bodyLen = snprintf(
      postBody, sizeof(postBody),
      "device_id=%s&sensor_value=%.2f&temperature=%.2f&ph=%.2f&tds=%.1f"
      "&water_level=%.2f&dissolved_oxygen=%.2f&ambient_temp=%.2f&humidity=%.2f"
      "&led_state=%s&pump_state=%s&active_sensors=%s&firmware_version=%s",
      encodedDeviceId, snap.moisture, snap.waterTemp, snap.ph, snap.tds,
      snap.waterLevel, snap.dissolvedOxygen, snap.ambientTemp, snap.humidity,
      currentLedState ? "on" : "off", currentPumpState ? "on" : "off",
      activeSensors, FIRMWARE_VERSION);

  if (bodyLen < 0 || bodyLen >= (int)sizeof(postBody)) {
    Serial.println("[ERROR] Telemetry payload exceeded postBody buffer");
    http.end();
    return false;
  }

  int httpCode = http.POST((uint8_t *)postBody, (size_t)bodyLen);
  bool sentOk = false;

  if (httpCode > 0) {
    String response = http.getString();
    if (httpCode == HTTP_CODE_OK) {
      Serial.printf("[TELEMETRY] Post successful. Status code: %d\n", httpCode);
      sentOk = true;
      // Backend records data and outputs inline list of pending commands immediately
      parseAndExecuteCommands(response);
    } else {
      Serial.printf("[ERROR] Telemetry rejected (HTTP %d): %s\n", httpCode,
                    response.c_str());
    }
  } else {
    Serial.printf("[ERROR] Telemetry upload failed: %s\n",
                  http.errorToString(httpCode).c_str());
  }
  http.end();
  return sentOk;
}

// ==========================================
// COMMAND FETCHING & EXECUTION
// ==========================================
void fetchPendingCommands() {
  if (WiFi.status() != WL_CONNECTED)
    return;

  char encodedDeviceId[64];
  urlEncode(deviceId, encodedDeviceId, sizeof(encodedDeviceId));

  char fetchUrl[224];
  snprintf(fetchUrl, sizeof(fetchUrl), "%s/commands?device_id=%s", serverURL,
           encodedDeviceId);

  HTTPClient http;
  if (!beginHttpClient(http, fetchUrl)) {
    return;
  }

  int httpCode = http.GET();

  if (httpCode == HTTP_CODE_OK) {
    String payload = http.getString();
    parseAndExecuteCommands(payload);
  } else if (httpCode == HTTP_CODE_NO_CONTENT) {
    // No commands pending, do nothing
  } else {
    // Silent errors for network robustness
  }
  http.end();
}

void parseAndExecuteCommands(const String &jsonPayload) {
  if (jsonPayload.length() == 0 || jsonPayload == "[]")
    return;

#if ARDUINOJSON_VERSION_MAJOR >= 7
  JsonDocument doc;
#else
  StaticJsonDocument<4096> doc;
#endif
  DeserializationError error = deserializeJson(doc, jsonPayload);

  if (error) {
    Serial.printf("[ERROR] JSON Deserialization failed: %s\n", error.c_str());
    return;
  }
  if (doc.overflowed()) {
    Serial.println("[ERROR] JSON document overflowed while parsing commands");
    return;
  }

  JsonArray array = doc.as<JsonArray>();
  for (JsonObject cmd : array) {
    int cmdId = cmd["id"] | 0;
    const char *commandType = cmd["commandType"] | "";
    const char *commandValue = cmd["commandValue"] | "";

    if (cmdId > 0 && wasRecentlyExecuted(cmdId)) {
      Serial.printf("[COMMAND] Command %d already executed; re-acknowledging only.\n", cmdId);
      confirmCommandToServer(cmdId, "Executed", "Duplicate delivery ignored");
      continue;
    }

    Serial.printf("[COMMAND] Processing Command ID %d: %s -> %s\n", cmdId,
                  commandType, commandValue);
    if (cmdId > 0)
      rememberExecuted(cmdId);
    executeCommand(cmdId, commandType, commandValue);
  }
}

void executeCommand(int cmdId, const char *type, const char *value) {
  const char *status = "Executed";
  const char *responseMsg = "OK";
  char msgBuf[96];

  if (strcmp(type, "led") == 0) {
    if (strcasecmp(value, "on") == 0 || strcmp(value, "1") == 0) {
      currentLedState = true;
    } else if (strcasecmp(value, "off") == 0 || strcmp(value, "0") == 0) {
      currentLedState = false;
    } else {
      status = "Failed";
      responseMsg = "Invalid LED state (use on/off/1/0)";
    }

    if (strcmp(status, "Executed") == 0) {
      digitalWrite(STATUS_LED_PIN, currentLedState ? HIGH : LOW);
      telemetryDirty = true;
      Serial.printf("[RELAY] 💡 Status LED written: %s\n",
                    currentLedState ? "ON" : "OFF");
    }
  } else if (strcmp(type, "pump") == 0) {
    bool targetPumpOn = false;
    if (strcasecmp(value, "on") == 0 || strcmp(value, "1") == 0) {
      isPumpActive = false; // Disables any active duration timer
      targetPumpOn = true;
    } else if (strcasecmp(value, "off") == 0 || strcmp(value, "0") == 0) {
      isPumpActive = false;
      targetPumpOn = false;
    } else {
      status = "Failed";
      responseMsg = "Invalid pump state (use on/off/1/0)";
    }

    if (strcmp(status, "Executed") == 0) {
      setPumpRelayState(targetPumpOn);
      Serial.printf("[RELAY] 💧 Peristaltic Pump written: %s\n",
                    currentPumpState ? "ON" : "OFF");
    }
  } else if (strcmp(type, "pump_duration") == 0) {
    int durationSec = 0;
    if (parseStrictInt(value, durationSec) && durationSec >= 1 &&
        durationSec <= 300) { // 5-minute maximum safety cap
      isPumpActive = true;
      pumpStartTime = millis();
      pumpDurationMs = (unsigned long)durationSec * 1000UL;
      setPumpRelayState(true);

      Serial.printf("[RELAY] 💧 Pump duration trigger. Running for %d seconds "
                    "(non-blocking).\n",
                    durationSec);
      snprintf(msgBuf, sizeof(msgBuf), "Watering started for %ds", durationSec);
      responseMsg = msgBuf;
    } else {
      status = "Failed";
      responseMsg = "Duration out of bounds (1-300 seconds)";
    }
  } else if (strcmp(type, "restart") == 0) {
    // Safety first: immediately turn OFF pump before confirming & rebooting
    isPumpActive = false;
    currentPumpState = false;
    digitalWrite(PUMP_RELAY_PIN, LOW);

    Serial.println(
        "[SYSTEM] Reboot command received. Pump stopped; restarting in 3s...");
    confirmCommandToServer(cmdId, "Executed", "Device rebooting");
    delay(3000);
    ESP.restart();
    return; // Will not reach
  } else if (strcmp(type, "sensor_interval") == 0) {
    int newInterval = -1;
    if (strcasecmp(value, "adaptive") == 0 ||
        (parseStrictInt(value, newInterval) && newInterval == 0)) {
      adaptiveTelemetryMode = true;
      telemetryDirty = true;
      Serial.println(
          "[SYSTEM] 3-gear adaptive telemetry enabled (30s cruise / 2s active).");
      responseMsg = "3-gear adaptive telemetry enabled (30s/2s)";
    } else if (parseStrictInt(value, newInterval) && newInterval >= 1 &&
               newInterval <= 3600) {
      adaptiveTelemetryMode = false;
      manualSensorIntervalMs = (unsigned long)newInterval * 1000UL;
      telemetryDirty = true;
      Serial.printf(
          "[SYSTEM] Fixed telemetry upload interval set to %d seconds.\n",
          newInterval);
      responseMsg = "Fixed telemetry interval updated";
    } else {
      status = "Failed";
      responseMsg = "Interval must be adaptive/0 or 1-3600 seconds";
    }
  } else if (strcmp(type, "gpio_write") == 0) {
    const char *colon = strchr(value, ':');
    if (colon == nullptr || colon == value || *(colon + 1) == '\0') {
      status = "Failed";
      responseMsg = "Invalid gpio_write format (expected pin:state)";
    } else {
      char pinStr[8];
      size_t pinLen = (size_t)(colon - value);
      if (pinLen >= sizeof(pinStr)) {
        status = "Failed";
        responseMsg = "Invalid GPIO pin";
      } else {
        memcpy(pinStr, value, pinLen);
        pinStr[pinLen] = '\0';
        const char *stateStr = colon + 1;

        int pin = -1;
        bool targetHigh = false;
        bool validState = false;
        if (strcmp(stateStr, "1") == 0 || strcasecmp(stateStr, "on") == 0 ||
            strcasecmp(stateStr, "high") == 0) {
          targetHigh = true;
          validState = true;
        } else if (strcmp(stateStr, "0") == 0 ||
                   strcasecmp(stateStr, "off") == 0 ||
                   strcasecmp(stateStr, "low") == 0) {
          targetHigh = false;
          validState = true;
        }

        if (!parseStrictInt(pinStr, pin) || !isSafeOutputGpio(pin)) {
          status = "Failed";
          responseMsg = "GPIO pin not in safe output whitelist";
        } else if (!validState) {
          status = "Failed";
          responseMsg = "Invalid GPIO state (use 0 or 1)";
        } else {
          pinMode(pin, OUTPUT);
          digitalWrite(pin, targetHigh ? HIGH : LOW);

          if (pin == STATUS_LED_PIN) {
            currentLedState = targetHigh;
            telemetryDirty = true;
          } else if (pin == PUMP_RELAY_PIN) {
            isPumpActive = false;
            setPumpRelayState(targetHigh);
          }

          Serial.printf("[GPIO] Pin %d written: %s\n", pin,
                        targetHigh ? "HIGH" : "LOW");
          snprintf(msgBuf, sizeof(msgBuf), "GPIO %d set to %s", pin,
                   targetHigh ? "HIGH" : "LOW");
          responseMsg = msgBuf;
        }
      }
    }
  } else {
    status = "Failed";
    responseMsg = "Unknown command parameters";
    Serial.printf("[WARNING] Unknown command commandType: %s\n", type);
  }

  // Send execution results back to backend to close control loop
  confirmCommandToServer(cmdId, status, responseMsg);
}

void confirmCommandToServer(int cmdId, const char *status,
                            const char *responseMsg) {
  if (wsConnected) {
    char ackJson[320];
    char safeResp[160];
    size_t n = 0;
    for (const char *c = responseMsg; *c && n < sizeof(safeResp) - 1; ++c) {
      safeResp[n++] = (*c == '"' || *c == '\\' || (unsigned char)*c < 0x20) ? ' ' : *c;
    }
    safeResp[n] = '\0';
    snprintf(ackJson, sizeof(ackJson),
             "{\"type\":\"ack\",\"command_id\":%d,\"status\":\"%s\",\"response\":\"%s\"}", cmdId,
             status, safeResp);
    if (wsClient.sendTXT(ackJson)) {
      lastWsActivityTime = millis();
      Serial.printf("[CONFIRM] Command %d resolved as %s (WebSocket).\n", cmdId, status);
      return;
    }
  }

  if (WiFi.status() != WL_CONNECTED)
    return;

  char confirmUrl[192];
  snprintf(confirmUrl, sizeof(confirmUrl), "%s/command-confirmation", serverURL);

  HTTPClient http;
  if (!beginHttpClient(http, confirmUrl)) {
    return;
  }
  http.addHeader("Content-Type", "application/x-www-form-urlencoded");

  char encodedDeviceId[64];
  char encodedResp[192];
  urlEncode(deviceId, encodedDeviceId, sizeof(encodedDeviceId));
  urlEncode(responseMsg, encodedResp, sizeof(encodedResp));

  char postBody[384];
  int bodyLen = snprintf(postBody, sizeof(postBody),
                         "device_id=%s&command_id=%d&status=%s&response=%s",
                         encodedDeviceId, cmdId, status, encodedResp);

  if (bodyLen < 0 || bodyLen >= (int)sizeof(postBody)) {
    Serial.println("[ERROR] Confirmation payload exceeded buffer");
    http.end();
    return;
  }

  int httpCode = http.POST((uint8_t *)postBody, (size_t)bodyLen);
  if (httpCode > 0) {
    Serial.printf("[CONFIRM] Command %d resolved as %s. Server return: %d\n",
                  cmdId, status, httpCode);
  } else {
    Serial.printf("[ERROR] Failed to send command confirmation: %s\n",
                  http.errorToString(httpCode).c_str());
  }
  http.end();
}

// ==========================================
// WEBSOCKET CHANNEL
// ==========================================
bool wasRecentlyExecuted(int cmdId) {
  for (int i = 0; i < RECENT_COMMAND_SLOTS; i++) {
    if (recentCommandIds[i] == cmdId)
      return true;
  }
  return false;
}

void rememberExecuted(int cmdId) {
  recentCommandIds[recentCommandNext] = cmdId;
  recentCommandNext = (recentCommandNext + 1) % RECENT_COMMAND_SLOTS;
}

void setupWebSocket() {
  if (!USE_WEBSOCKET)
    return;

  char path[128];
  char encodedDeviceId[64];
  urlEncode(deviceId, encodedDeviceId, sizeof(encodedDeviceId));
  snprintf(path, sizeof(path), "/ws/device?device_id=%s", encodedDeviceId);

  if (wsUseTls) {
    if (wsRootCA != nullptr)
      wsClient.beginSslWithCA(wsHost, wsPort, path, wsRootCA);
    else
      wsClient.beginSSL(wsHost, wsPort, path);
  } else {
    wsClient.begin(wsHost, wsPort, path);
  }

  if (deviceApiKey[0] != '\0') {
    static char headers[160];
    snprintf(headers, sizeof(headers), "X-Device-Key: %s", deviceApiKey);
    wsClient.setExtraHeaders(headers);
  }
  wsClient.onEvent(onWebSocketEvent);
  wsClient.setReconnectInterval(3000);
  wsClient.enableHeartbeat(15000, 4000, 2); // detect half-open links and reconnect
}

void onWebSocketEvent(WStype_t type, uint8_t *payload, size_t length) {
  switch (type) {
  case WStype_CONNECTED:
    wsConnected = true;
    lastWsActivityTime = millis();
    Serial.println("[WS] Connected");
    telemetryDirty = true;
    break;
  case WStype_DISCONNECTED:
    if (wsConnected)
      Serial.println("[WS] Disconnected; falling back to HTTP polling");
    wsConnected = false;
    break;
  case WStype_TEXT: {
#if ARDUINOJSON_VERSION_MAJOR >= 7
    JsonDocument doc;
#else
    StaticJsonDocument<2048> doc;
#endif
    if (deserializeJson(doc, payload, length))
      return;
    const char *msgType = doc["type"] | "";
    if (strcmp(msgType, "commands") == 0) {
      String commands;
      serializeJson(doc["commands"], commands);
      parseAndExecuteCommands(commands);
    }
    break;
  }
  default:
    break;
  }
}

bool sendTelemetryOverWebSocket(float moisture, float waterTemp, float ph, float tds, float waterLevel,
                                float dissolvedOxygen, float ambientTemp, float humidity) {
  char json[512];
  int len = snprintf(json, sizeof(json),
                     "{\"type\":\"telemetry\",\"device_id\":\"%s\",\"sensor_value\":%.2f,"
                     "\"temperature\":%.2f,\"ph\":%.2f,\"tds\":%.1f,\"water_level\":%.2f,"
                     "\"dissolved_oxygen\":%.2f,\"ambient_temp\":%.2f,\"humidity\":%.2f,"
                     "\"led_state\":\"%s\",\"pump_state\":\"%s\",\"active_sensors\":\"%s\","
                     "\"firmware_version\":\"%s\"}",
                     deviceId, moisture, waterTemp, ph, tds, waterLevel, dissolvedOxygen, ambientTemp, humidity,
                     currentLedState ? "on" : "off", currentPumpState ? "on" : "off", activeSensors,
                     FIRMWARE_VERSION);
  if (len < 0 || len >= (int)sizeof(json))
    return false;
  return wsClient.sendTXT(json);
}

// ==========================================
// CALIBRATION & ANALOG SENSOR READ ROUTINES
// ==========================================
float readFilteredVoltage(uint8_t pin) {
  // 9-sample median filter (<0.5 ms) eliminates single-read ESP32 12-bit ADC spikes
  const int SAMPLES = 9;
  int mvBuf[SAMPLES];
  for (int i = 0; i < SAMPLES; i++) {
    int rawAdc = analogRead(pin);
    mvBuf[i] = (rawAdc == 0) ? 0 : analogReadMilliVolts(pin);
  }
  return getMedianNum(mvBuf, SAMPLES) / 1000.0f;
}

float readPhSensor() {
  float voltage = readFilteredVoltage(PIN_PH_PROBE);
  // Standard pH probe has a negative Nernst slope (~ -59.16 mV/pH), calibrated around pH 7.0 at 1.65V
  float ph = 7.0f + (1.65f - voltage) * 3.5f;
  if (ph < 0.0f)
    ph = 0.0f;
  if (ph > 14.0f)
    ph = 14.0f;
  return ph;
}

void sampleTdsSensor() {
  int rawAdc = analogRead(PIN_TDS_PROBE);
  // ESP32 ADC1 (11dB) eFuse calibration maps raw == 0 to a ~142 mV floor.
  // Checking rawAdc == 0 first avoids phantom ppm readings when the probe is dry.
  int mv = (rawAdc == 0) ? 0 : analogReadMilliVolts(PIN_TDS_PROBE);
  tdsSampleBuffer[tdsSampleIndex] = mv;
  tdsSampleIndex = (tdsSampleIndex + 1) % TDS_SAMPLE_COUNT;
  if (tdsSampleFilled < TDS_SAMPLE_COUNT) {
    tdsSampleFilled++;
  }
}

float getMedianNum(const int bArray[], int iFilterLen) {
  if (iFilterLen <= 0) {
    return 0.0f;
  }

  int bTab[TDS_SAMPLE_COUNT];
  for (int i = 0; i < iFilterLen; i++) {
    bTab[i] = bArray[i];
  }

  for (int j = 0; j < iFilterLen - 1; j++) {
    for (int i = 0; i < iFilterLen - j - 1; i++) {
      if (bTab[i] > bTab[i + 1]) {
        int bTemp = bTab[i];
        bTab[i] = bTab[i + 1];
        bTab[i + 1] = bTemp;
      }
    }
  }

  if ((iFilterLen & 1) > 0) {
    return (float)bTab[(iFilterLen - 1) / 2];
  } else {
    return (bTab[iFilterLen / 2] + bTab[iFilterLen / 2 - 1]) / 2.0f;
  }
}

float readTdsSensor(float waterTempC) {
  float averageVoltage = 0.0;

  if (tdsSampleFilled > 0) {
    float medianMilliVolts = getMedianNum(tdsSampleBuffer, tdsSampleFilled);
    averageVoltage = medianMilliVolts / 1000.0f;
  } else {
    int rawAdc = analogRead(PIN_TDS_PROBE);
    averageVoltage =
        (rawAdc == 0) ? 0.0f : (analogReadMilliVolts(PIN_TDS_PROBE) / 1000.0f);
  }

  if (averageVoltage <= 0.0f) {
    return 0.0f;
  }

  // Guard against uninitialized/faulty temperature readings (e.g. 0.0°C) causing 8x cubic TDS spikes
  if (waterTempC <= 0.5f || waterTempC > 60.0f) {
    waterTempC = TDS_DEFAULT_TEMP_C;
  }

  // Temperature compensation formula (normalized to 25 °C)
  float compensationCoefficient = 1.0f + 0.02f * (waterTempC - 25.0f);
  if (compensationCoefficient <= 0.0f) {
    compensationCoefficient = 1.0f;
  }
  float compensationVoltage = averageVoltage / compensationCoefficient;

  // DFRobot Gravity Analog TDS cubic conversion (EC to TDS in ppm)
  float tds =
      (133.42f * compensationVoltage * compensationVoltage * compensationVoltage -
       255.86f * compensationVoltage * compensationVoltage +
       857.39f * compensationVoltage) *
      TDS_FACTOR * TDS_K_VALUE;

  if (tds < 0.0f)
    tds = 0.0f;
  return tds; // ppm
}

float readWaterTempSensor() {
  // TODO: Replace with real DS18B20 reading (OneWire & DallasTemperature)
  // and set ENABLE_WATER_TEMP_SENSOR to true once wired.
  return 0.0;
}

float readWaterLevelSensor() {
  float voltage = readFilteredVoltage(PIN_WATER_LEVEL);
  float span = WATER_LEVEL_FULL_VOLTAGE - WATER_LEVEL_DRY_VOLTAGE;
  if (span <= 0.001f) {
    return 0.0f;
  }
  float levelPercent = ((voltage - WATER_LEVEL_DRY_VOLTAGE) / span) * 100.0f;
  if (levelPercent > 100.0f)
    levelPercent = 100.0f;
  if (levelPercent < 0.0f)
    levelPercent = 0.0f;
  return levelPercent; // % full
}

float readDissolvedOxygenSensor() {
  float voltage = readFilteredVoltage(PIN_DO_PROBE);
  // Dissolved Oxygen mapping placeholder: DO (mg/L) = 16/3 * voltage
  float dissolvedOxygen = (16.0f / 3.0f) * voltage;
  if (dissolvedOxygen < 0.0f)
    dissolvedOxygen = 0.0f;
  return dissolvedOxygen; // mg/L
}

float readAmbientTempSensor() {
  // TODO: Replace with real DHT22 temperature reading
  // and set ENABLE_AMBIENT_TEMP_SENSOR to true once wired.
  return 0.0;
}

float readHumiditySensor() {
  // TODO: Replace with real DHT22 relative humidity reading
  // and set ENABLE_HUMIDITY_SENSOR to true once wired.
  return 0.0;
}

float readMoistureSensor() {
  float voltage = readFilteredVoltage(PIN_MOISTURE);
  // Inverted sensor: high voltage = dry (0%), low voltage = wet (100%)
  float span = MOISTURE_DRY_VOLTAGE - MOISTURE_WET_VOLTAGE;
  if (span <= 0.001f) {
    return 0.0f;
  }
  float moisturePercent = ((MOISTURE_DRY_VOLTAGE - voltage) / span) * 100.0f;
  if (moisturePercent > 100.0f)
    moisturePercent = 100.0f;
  if (moisturePercent < 0.0f)
    moisturePercent = 0.0f;
  return moisturePercent; // %
}

// ==========================================
// NETWORK ROBUSTNESS & WIFI MANAGEMENT
// ==========================================
void connectWiFi() {
  Serial.print("[WIFI] Connecting to SSID: ");
  Serial.println(ssid);

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false); // Disable modem sleep to prevent 100-300ms beacon wakeup jitter
  netClient.setNoDelay(true); // Disable Nagle's algorithm for low-latency HTTP writes

  WiFi.begin(ssid, password);

  int retryCount = 0;
  while (WiFi.status() != WL_CONNECTED && retryCount < 20) {
    delay(500);
    Serial.print(".");
    retryCount++;
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("\n[WIFI] Connected successfully!");
    Serial.printf("[WIFI] Assigned Node IP Address: %s\n",
                  WiFi.localIP().toString().c_str());
  } else {
    Serial.println("\n[WIFI] Connection timed out. Will retry Wi-Fi automatically in background.");
  }
}

void checkWiFiConnection() {
  if (WiFi.status() != WL_CONNECTED) {
    // Non-blocking reconnect trigger: avoids tearing down driver state via disconnect()+begin()
    static unsigned long lastWiFiCheck = 0;
    if (millis() - lastWiFiCheck >= 15000) {
      lastWiFiCheck = millis();
      Serial.println("[WIFI] Connection lost. Re-attempting handshake...");
      WiFi.reconnect();
    }
  }
}
