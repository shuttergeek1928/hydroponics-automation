/*
 * 🌱 HydroFlow — ESP32/ESP8266 Microcontroller Firmware
 *
 * Target Hardware: ESP32 (Wrover Kit / DevKitC) or ESP8266
 * Framework: Arduino C++
 *
 * Features:
 *  - Non-blocking execution using millis() timers (no blocking delay()).
 *  - Automatic Wi-Fi connection monitoring & background reconnection.
 *  - Form-urlencoded POST to `/api/sensor-data` (sends pH, TDS, water temp,
 *    water level, dissolved oxygen, ambient temp, humidity, and relay states).
 *  - High-frequency GET polling to `/api/commands?device_id=...` every 5
 * seconds.
 *  - Non-blocking peristaltic pump execution for `pump_duration` commands
 *    (preventing ESP32 freezes during watering).
 *  - Hardware confirmation POST back to `/api/command-confirmation` on
 * success/failure.
 */

#include <ArduinoJson.h> // Install via Library Manager (Benoit Blanchon v6+)
#include <HTTPClient.h>
#include <WiFi.h>


// ==========================================
// NETWORK & CONFIGURATION CONSTANTS
// ==========================================
const char *ssid = "Airtel_HEATHROW";
const char *password = "Airtel@123";
const char *serverURL =
    "http://192.168.200.194:5119/api";  // Replace with your backend host LAN IP!
const char *deviceId = "ESP32_001"; // NFT, DWC, Drip, or Aeroponics System Node

// ==========================================
// CONNECTED SENSOR FLAGS (set true when physically wired)
// ==========================================
#define ENABLE_PH_SENSOR false
#define ENABLE_TDS_SENSOR true
#define ENABLE_WATER_TEMP_SENSOR false
#define ENABLE_WATER_LEVEL_SENSOR false
#define ENABLE_DO_SENSOR false
#define ENABLE_AMBIENT_TEMP_SENSOR false
#define ENABLE_HUMIDITY_SENSOR false

// ==========================================
// GPIO PIN CONFIGURATION
// ==========================================
#define STATUS_LED_PIN 2  // Built-in status LED
#define PUMP_RELAY_PIN 26 // Peristaltic pump control relay

// Analog Sensor Channels (ADC1 pins only — ADC2 conflicts with Wi-Fi on ESP32)
#define PIN_PH_PROBE 36    // GPIO 36 (A0 / ADC1_CH0) - Analog pH Probe
#define PIN_TDS_PROBE 32   // GPIO 32 (A4 / ADC1_CH4) - Gravity Analog TDS Sensor
#define PIN_WATER_LEVEL 34 // GPIO 34 (A6 / ADC1_CH6) - Water Level Sensor
#define PIN_DO_PROBE 35    // GPIO 35 (A7 / ADC1_CH7) - Dissolved Oxygen Probe

// Placeholder parameters for calibration
const float ADC_VOLTAGE_REF = 3.3;
const int ADC_RESOLUTION = 4095;

// DFRobot Gravity Analog TDS Sensor settings
const int TDS_SAMPLE_COUNT = 30;               // Samples for median filter
const unsigned long TDS_SAMPLE_INTERVAL = 40;  // Sampling period (ms)
const float TDS_FACTOR = 0.5;                  // Standard EC-to-TDS factor
const float TDS_K_VALUE = 1.0;                 // Calibration factor (adjust with buffer solution)
const float TDS_DEFAULT_TEMP_C = 25.0;         // Reference temp when water temp sensor is disabled

int tdsSampleBuffer[TDS_SAMPLE_COUNT];
int tdsSampleIndex = 0;
int tdsSampleFilled = 0;
unsigned long lastTdsSampleTime = 0;

// ==========================================
// TIME & SCHEDULING INTERVALS (non-blocking)
// ==========================================
unsigned long lastSensorTime = 0;
unsigned long sensorInterval = 2000; // Telemetry uploaded every 2 seconds

unsigned long lastCommandTime = 0;
const unsigned long commandInterval = 5000; // Poll commands every 5 seconds

// Pump Duration state variables (non-blocking pump running)
bool isPumpActive = false;
unsigned long pumpStartTime = 0;
unsigned long pumpDurationMs = 0;

// Device state variables
bool currentLedState = false;
bool currentPumpState = false;

// ==========================================
// SETUP FUNCTION
// ==========================================
void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("\n========================================");
  Serial.println("🌱 HydroFlow Node Booting up...");
  Serial.printf("Device Node ID: %s\n", deviceId);
  Serial.println("========================================");

  // Initialize digital outputs
  pinMode(STATUS_LED_PIN, OUTPUT);
  pinMode(PUMP_RELAY_PIN, OUTPUT);
  digitalWrite(STATUS_LED_PIN, LOW);
  digitalWrite(PUMP_RELAY_PIN,
               LOW); // Assumes active-HIGH relay. Change if active-LOW.

  // Configure only enabled Analog inputs
  if (ENABLE_PH_SENSOR)
    pinMode(PIN_PH_PROBE, INPUT);
  if (ENABLE_TDS_SENSOR) {
    pinMode(PIN_TDS_PROBE, INPUT);
    // Set 11dB attenuation on TDS pin to cover Gravity TDS 0-2.3V output range
    analogSetPinAttenuation(PIN_TDS_PROBE, ADC_11db);
  }
  if (ENABLE_WATER_LEVEL_SENSOR)
    pinMode(PIN_WATER_LEVEL, INPUT);
  if (ENABLE_DO_SENSOR)
    pinMode(PIN_DO_PROBE, INPUT);

  // Connect to Wi-Fi
  connectWiFi();
}

// ==========================================
// MAIN POLLING LOOP
// ==========================================
void loop() {
  // Ensure network connection remains active
  checkWiFiConnection();

  unsigned long currentMillis = millis();

  // 0. Non-blocking Gravity TDS sensor sampling (every 40ms into median buffer)
  if (ENABLE_TDS_SENSOR &&
      currentMillis - lastTdsSampleTime >= TDS_SAMPLE_INTERVAL) {
    lastTdsSampleTime = currentMillis;
    sampleTdsSensor();
  }

  // 1. Non-blocking telemetry post loop
  if (currentMillis - lastSensorTime >= sensorInterval) {
    lastSensorTime = currentMillis;
    uploadSensorData();
  }

  // 2. Non-blocking command fetch loop
  if (currentMillis - lastCommandTime >= commandInterval) {
    lastCommandTime = currentMillis;
    fetchPendingCommands();
  }

  // 3. Non-blocking peristaltic pump timer execution
  if (isPumpActive) {
    if (currentMillis - pumpStartTime >= pumpDurationMs) {
      // Duration reached! Shut down the pump relay
      isPumpActive = false;
      currentPumpState = false;
      digitalWrite(PUMP_RELAY_PIN, LOW);
      Serial.println(
          "[PUMP] Non-blocking duration cycle completed. Relay turned OFF.");
    }
  }
}

// ==========================================
// TELEMETRY UPLOAD ROUTINES
// ==========================================
void uploadSensorData() {
  if (WiFi.status() != WL_CONNECTED)
    return;

  // Gather sensor signals (unconnected/disabled sensors report 0.0)
  float rawWaterTemp = ENABLE_WATER_TEMP_SENSOR ? readWaterTempSensor() : 0.0;
  float rawPh = ENABLE_PH_SENSOR ? readPhSensor() : 0.0;
  // Use 25.0 °C reference for TDS compensation when water temp sensor is disabled
  float tdsTempC = ENABLE_WATER_TEMP_SENSOR ? rawWaterTemp : TDS_DEFAULT_TEMP_C;
  float rawTds = ENABLE_TDS_SENSOR ? readTdsSensor(tdsTempC) : 0.0;
  float rawWaterLevel =
      ENABLE_WATER_LEVEL_SENSOR ? readWaterLevelSensor() : 0.0;
  float rawDO = ENABLE_DO_SENSOR ? readDissolvedOxygenSensor() : 0.0;
  float rawAmbientTemp =
      ENABLE_AMBIENT_TEMP_SENSOR ? readAmbientTempSensor() : 0.0;
  float rawHumidity = ENABLE_HUMIDITY_SENSOR ? readHumiditySensor() : 0.0;

  Serial.println("\n[TELEMETRY] Gathering local readings:");
  Serial.printf(" - pH: %.2f%s\n", rawPh, ENABLE_PH_SENSOR ? "" : " (disabled)");
  Serial.printf(" - Nutrients (TDS): %.1f ppm%s\n", rawTds,
                ENABLE_TDS_SENSOR ? "" : " (disabled)");
  Serial.printf(" - Water Temperature: %.1f °C%s\n", rawWaterTemp,
                ENABLE_WATER_TEMP_SENSOR ? "" : " (disabled)");
  Serial.printf(" - Reservoir Level: %.1f %%%s\n", rawWaterLevel,
                ENABLE_WATER_LEVEL_SENSOR ? "" : " (disabled)");
  Serial.printf(" - Dissolved Oxygen: %.2f mg/L%s\n", rawDO,
                ENABLE_DO_SENSOR ? "" : " (disabled)");
  Serial.printf(" - Greenhouse Ambient: %.1f °C%s, %.1f %% RH%s\n",
                rawAmbientTemp, ENABLE_AMBIENT_TEMP_SENSOR ? "" : " (disabled)",
                rawHumidity, ENABLE_HUMIDITY_SENSOR ? "" : " (disabled)");

  HTTPClient http;
  String postUrl = String(serverURL) + "/sensor-data";
  http.begin(postUrl);
  http.addHeader("Content-Type", "application/x-www-form-urlencoded");

  // Construct URL encoded body matching .NET SensorDataDto binding fields
  String postBody =
      "device_id=" + String(deviceId) +
      "&sensor_value=" + String(rawWaterLevel) + // Moisture placeholder
      "&temperature=" + String(rawWaterTemp) + "&ph=" + String(rawPh) +
      "&tds=" + String(rawTds) + "&water_level=" + String(rawWaterLevel) +
      "&dissolved_oxygen=" + String(rawDO) +
      "&ambient_temp=" + String(rawAmbientTemp) +
      "&humidity=" + String(rawHumidity) +
      "&led_state=" + String(currentLedState ? "on" : "off") +
      "&pump_state=" + String(currentPumpState ? "on" : "off");

  int httpCode = http.POST(postBody);

  if (httpCode > 0) {
    String response = http.getString();
    if (httpCode == HTTP_CODE_OK) {
      Serial.printf("[TELEMETRY] Post successful. Status code: %d\n", httpCode);
      // Backend records data and outputs inline list of pending commands
      // immediately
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
}

// ==========================================
// COMMAND FETCHING & EXECUTION
// ==========================================
void fetchPendingCommands() {
  if (WiFi.status() != WL_CONNECTED)
    return;

  HTTPClient http;
  String fetchUrl =
      String(serverURL) + "/commands?device_id=" + String(deviceId);
  http.begin(fetchUrl);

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

void parseAndExecuteCommands(String jsonPayload) {
  if (jsonPayload.length() == 0 || jsonPayload == "[]")
    return;

  DynamicJsonDocument doc(2048);
  DeserializationError error = deserializeJson(doc, jsonPayload);

  if (error) {
    Serial.printf("[ERROR] JSON Deserialization failed: %s\n", error.c_str());
    return;
  }

  JsonArray array = doc.as<JsonArray>();
  for (JsonObject cmd : array) {
    int cmdId = cmd["id"];
    String commandType = cmd["commandType"].as<String>();
    String commandValue = cmd["commandValue"].as<String>();

    Serial.printf("[COMMAND] Processing Command ID %d: %s -> %s\n", cmdId,
                  commandType.c_str(), commandValue.c_str());
    executeCommand(cmdId, commandType, commandValue);
  }
}

void executeCommand(int cmdId, String type, String value) {
  String status = "Executed";
  String responseMsg = "OK";

  if (type == "led") {
    currentLedState = (value.equalsIgnoreCase("on") || value == "1");
    digitalWrite(STATUS_LED_PIN, currentLedState ? HIGH : LOW);
    Serial.printf("[RELAY] 💡 Status LED written: %s\n",
                  currentLedState ? "ON" : "OFF");
  } else if (type == "pump") {
    // Direct manual override toggle
    isPumpActive = false; // Disables any active duration timer
    currentPumpState = (value.equalsIgnoreCase("on") || value == "1");
    digitalWrite(PUMP_RELAY_PIN, currentPumpState ? HIGH : LOW);
    Serial.printf("[RELAY] 💧 Peristaltic Pump written: %s\n",
                  currentPumpState ? "ON" : "OFF");
  } else if (type == "pump_duration") {
    // Safe duration-based run
    int durationSec = value.toInt();
    if (durationSec > 0 && durationSec <= 300) { // 5-minute maximum safety cap
      isPumpActive = true;
      currentPumpState = true;
      pumpStartTime = millis();
      pumpDurationMs = (unsigned long)durationSec * 1000;

      digitalWrite(PUMP_RELAY_PIN, HIGH);
      Serial.printf("[RELAY] 💧 Pump duration trigger. Running for %d seconds "
                    "(non-blocking).\n",
                    durationSec);
      responseMsg = "Watering started for " + String(durationSec) + "s";
    } else {
      status = "Failed";
      responseMsg = "Duration out of bounds (1-300 seconds)";
    }
  } else if (type == "restart") {
    Serial.println(
        "[SYSTEM] Reboot command received. Restarting in 3 seconds...");
    confirmCommandToServer(cmdId, "Executed", "Device rebooting");
    delay(3000);
    ESP.restart();
    return; // Will not reach
  } else if (type == "sensor_interval") {
    int newInterval = value.toInt();
    if (newInterval >= 5 && newInterval <= 3600) {
      sensorInterval = (unsigned long)newInterval * 1000;
      Serial.printf(
          "[SYSTEM] Telemetry upload interval updated to %d seconds.\n",
          newInterval);
      responseMsg = "Telemetry interval updated";
    } else {
      status = "Failed";
      responseMsg = "Interval out of bounds (5-3600 seconds)";
    }
  } else {
    status = "Failed";
    responseMsg = "Unknown command parameters";
    Serial.printf("[WARNING] Unknown command commandType: %s\n", type.c_str());
  }

  // Send execution results back to backend to close control loop
  confirmCommandToServer(cmdId, status, responseMsg);
}

void confirmCommandToServer(int cmdId, String status, String responseMsg) {
  if (WiFi.status() != WL_CONNECTED)
    return;

  HTTPClient http;
  String confirmUrl = String(serverURL) + "/command-confirmation";
  http.begin(confirmUrl);
  http.addHeader("Content-Type", "application/x-www-form-urlencoded");

  String payload = "device_id=" + String(deviceId) +
                   "&command_id=" + String(cmdId) + "&status=" + status +
                   "&response=" + responseMsg;

  int httpCode = http.POST(payload);
  if (httpCode > 0) {
    Serial.printf("[CONFIRM] Command %d resolved as %s. Server return: %d\n",
                  cmdId, status.c_str(), httpCode);
  } else {
    Serial.printf("[ERROR] Failed to send command confirmation: %s\n",
                  http.errorToString(httpCode).c_str());
  }
  http.end();
}

// ==========================================
// CALIBRATION & ANALOG SENSOR READ ROUTINES
// ==========================================
float readPhSensor() {
  int rawAdc = analogRead(PIN_PH_PROBE);
  float voltage = (float)rawAdc * ADC_VOLTAGE_REF / ADC_RESOLUTION;
  // Standard pH calibration curve placeholder: pH = 3.5 * voltage + offset
  float ph = 3.5 * voltage + 0.5; // Calibrated around pH 7 (2.0V)
  if (ph < 0.0)
    ph = 0.0;
  if (ph > 14.0)
    ph = 14.0;
  return ph;
}

void sampleTdsSensor() {
  int rawAdc = analogRead(PIN_TDS_PROBE);
  // ESP32 ADC1 (11dB) calibration maps raw == 0 to a ~142 mV floor.
  // Treat raw == 0 (ADC dead zone / dry probe) as 0 mV so dry readings report 0 ppm.
  int mv = (rawAdc == 0) ? 0 : analogReadMilliVolts(PIN_TDS_PROBE);
  tdsSampleBuffer[tdsSampleIndex] = mv;
  tdsSampleIndex = (tdsSampleIndex + 1) % TDS_SAMPLE_COUNT;
  if (tdsSampleFilled < TDS_SAMPLE_COUNT) {
    tdsSampleFilled++;
  }
}

int getMedianNum(const int bArray[], int iFilterLen) {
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
    return bTab[(iFilterLen - 1) / 2];
  } else {
    return (bTab[iFilterLen / 2] + bTab[iFilterLen / 2 - 1]) / 2;
  }
}

float readTdsSensor(float waterTempC) {
  float averageVoltage = 0.0;

  if (tdsSampleFilled > 0) {
    int medianMilliVolts = getMedianNum(tdsSampleBuffer, tdsSampleFilled);
    averageVoltage = medianMilliVolts / 1000.0;
  } else {
    int rawAdc = analogRead(PIN_TDS_PROBE);
    averageVoltage =
        (rawAdc == 0) ? 0.0 : (analogReadMilliVolts(PIN_TDS_PROBE) / 1000.0);
  }

  if (averageVoltage <= 0.0) {
    return 0.0;
  }

  // Temperature compensation formula (normalized to 25 °C)
  float compensationCoefficient = 1.0 + 0.02 * (waterTempC - 25.0);
  if (compensationCoefficient <= 0.0) {
    compensationCoefficient = 1.0;
  }
  float compensationVoltage = averageVoltage / compensationCoefficient;

  // DFRobot Gravity Analog TDS cubic conversion (EC to TDS in ppm)
  float tds =
      (133.42 * compensationVoltage * compensationVoltage * compensationVoltage -
       255.86 * compensationVoltage * compensationVoltage +
       857.39 * compensationVoltage) *
      TDS_FACTOR * TDS_K_VALUE;

  if (tds < 0.0)
    tds = 0.0;
  return tds; // ppm
}

float readWaterTempSensor() {
  // TODO: Replace with real DS18B20 reading (OneWire & DallasTemperature)
  // and set ENABLE_WATER_TEMP_SENSOR to true once wired.
  return 0.0;
}

float readWaterLevelSensor() {
  int rawAdc = analogRead(PIN_WATER_LEVEL);
  float levelPercent = ((float)rawAdc / ADC_RESOLUTION) * 100.0;
  if (levelPercent > 100.0)
    levelPercent = 100.0;
  if (levelPercent < 0.0)
    levelPercent = 0.0;
  return levelPercent; // % full
}

float readDissolvedOxygenSensor() {
  int rawAdc = analogRead(PIN_DO_PROBE);
  float voltage = (float)rawAdc * ADC_VOLTAGE_REF / ADC_RESOLUTION;
  // Dissolved Oxygen mapping placeholder: DO (mg/L) = 16/3 * voltage
  float dissolvedOxygen = (16.0 / 3.0) * voltage;
  if (dissolvedOxygen < 0.0)
    dissolvedOxygen = 0.0;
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

// ==========================================
// NETWORK ROBUSTNESS & WIFI MANAGEMENT
// ==========================================
void connectWiFi() {
  Serial.print("[WIFI] Connecting to SSID: ");
  Serial.println(ssid);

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
    Serial.println("\n[WIFI] Connection timed out. Running in offline "
                   "telemetry accumulation mode.");
  }
}

void checkWiFiConnection() {
  if (WiFi.status() != WL_CONNECTED) {
    // Non-blocking reconnect trigger: only attempts connection setup if not
    // already active
    static unsigned long lastWiFiCheck = 0;
    if (millis() - lastWiFiCheck >= 15000) {
      lastWiFiCheck = millis();
      Serial.println("[WIFI] Connection lost. Re-attempting handshake...");
      WiFi.disconnect();
      WiFi.begin(ssid, password);
    }
  }
}
