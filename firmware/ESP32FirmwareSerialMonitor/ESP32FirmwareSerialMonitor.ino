/*
 * 🌱 HydroFlow — ESP32 Serial Monitor Firmware (Offline / No Server APIs)
 *
 * Target Hardware: ESP32 (Wrover Kit / DevKitC)
 * Framework: Arduino C++
 *
 * Features:
 *  - Mirrors ESP32Firmware.ino sensor configuration & read logic without
 *    Wi-Fi or server API calls.
 *  - Per-sensor ENABLE_*_SENSOR flags (no dummy/random values, no floating pins).
 *  - Non-blocking 40 ms sampling with 30-sample median filter & temperature
 *    compensation for the DFRobot Gravity Analog TDS sensor.
 *  - Prints enabled sensor readings to Serial Monitor (115200 baud) every 2s.
 */

#include <math.h>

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
int tdsRawBuffer[TDS_SAMPLE_COUNT];
int tdsSampleIndex = 0;
int tdsSampleFilled = 0;
unsigned long lastTdsSampleTime = 0;

// ==========================================
// TIME & SCHEDULING INTERVALS (non-blocking)
// ==========================================
unsigned long lastPrintTime = 0;
const unsigned long printInterval = 2000; // Print readings every 2 seconds

// ==========================================
// FORWARD DECLARATIONS
// ==========================================
void printSensorReadings();
float readPhSensor();
void sampleTdsSensor();
float getMedianNum(const int bArray[], int iFilterLen);
float readTdsVoltage();
float calculateTdsFromVoltage(float averageVoltage, float waterTempC);
float readTdsSensor(float waterTempC);
float readWaterTempSensor();
float readWaterLevelSensor();
float readDissolvedOxygenSensor();
float readAmbientTempSensor();
float readHumiditySensor();
float readMoistureSensor();

// ==========================================
// SETUP FUNCTION
// ==========================================
void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("\n========================================");
  Serial.println("🌱 HydroFlow Serial Monitor Mode");
  Serial.println("   (Offline — No Wi-Fi / No API Calls)");
  Serial.println("========================================");

  // Initialize digital outputs in safe OFF state
  pinMode(STATUS_LED_PIN, OUTPUT);
  pinMode(PUMP_RELAY_PIN, OUTPUT);
  digitalWrite(STATUS_LED_PIN, LOW);
  digitalWrite(PUMP_RELAY_PIN, LOW);

  // Configure only enabled Analog inputs with consistent 11dB attenuation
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
}

// ==========================================
// MAIN POLLING LOOP
// ==========================================
void loop() {
  unsigned long currentMillis = millis();

  // 1. Non-blocking Gravity TDS sensor sampling (every 40ms into median buffer)
  if (ENABLE_TDS_SENSOR &&
      currentMillis - lastTdsSampleTime >= TDS_SAMPLE_INTERVAL) {
    lastTdsSampleTime = currentMillis;
    sampleTdsSensor();
  }

  // 2. Non-blocking Serial Monitor output
  if (currentMillis - lastPrintTime >= printInterval) {
    lastPrintTime = currentMillis;
    printSensorReadings();
  }
}

// ==========================================
// SERIAL MONITOR OUTPUT ROUTINE
// ==========================================
void printSensorReadings() {
  float rawWaterTemp = ENABLE_WATER_TEMP_SENSOR ? readWaterTempSensor() : 0.0;
  float rawPh = ENABLE_PH_SENSOR ? readPhSensor() : 0.0;
  float tdsTempC = ENABLE_WATER_TEMP_SENSOR ? rawWaterTemp : TDS_DEFAULT_TEMP_C;
  float rawWaterLevel =
      ENABLE_WATER_LEVEL_SENSOR ? readWaterLevelSensor() : 0.0;
  float rawDO = ENABLE_DO_SENSOR ? readDissolvedOxygenSensor() : 0.0;
  float rawAmbientTemp =
      ENABLE_AMBIENT_TEMP_SENSOR ? readAmbientTempSensor() : 0.0;
  float rawHumidity = ENABLE_HUMIDITY_SENSOR ? readHumiditySensor() : 0.0;
  float rawMoisture = ENABLE_MOISTURE_SENSOR ? readMoistureSensor() : 0.0;

  Serial.printf("\n[SENSORS] Uptime: %lu s\n", millis() / 1000);
  if (ENABLE_PH_SENSOR)
    Serial.printf(" - pH:                 %.2f\n", rawPh);
  if (ENABLE_TDS_SENSOR) {
    if (tdsSampleFilled == 0) {
      sampleTdsSensor();
    }
    int medianRaw = (int)round(getMedianNum(tdsRawBuffer, tdsSampleFilled));
    float tdsVoltage =
        getMedianNum(tdsSampleBuffer, tdsSampleFilled) / 1000.0f;
    float rawTds = calculateTdsFromVoltage(tdsVoltage, tdsTempC);
    Serial.printf(" - TDS (Nutrients):    %.1f ppm (Raw ADC: %d, %.3f V, %d/%d samples)\n",
                  rawTds, medianRaw, tdsVoltage, tdsSampleFilled,
                  TDS_SAMPLE_COUNT);
  }
  if (ENABLE_WATER_TEMP_SENSOR)
    Serial.printf(" - Water Temperature:  %.1f °C\n", rawWaterTemp);
  if (ENABLE_WATER_LEVEL_SENSOR) {
    int wlRaw = analogRead(PIN_WATER_LEVEL);
    float wlVolts =
        (wlRaw == 0) ? 0.0f : (analogReadMilliVolts(PIN_WATER_LEVEL) / 1000.0f);
    Serial.printf(" - Water Level:        %.1f %% (Raw ADC: %d, %.3f V)\n",
                  rawWaterLevel, wlRaw, wlVolts);
  }
  if (ENABLE_DO_SENSOR)
    Serial.printf(" - Dissolved Oxygen:   %.2f mg/L\n", rawDO);
  if (ENABLE_AMBIENT_TEMP_SENSOR)
    Serial.printf(" - Ambient Temp:       %.1f °C\n", rawAmbientTemp);
  if (ENABLE_HUMIDITY_SENSOR)
    Serial.printf(" - Humidity:           %.1f %% RH\n", rawHumidity);
  if (ENABLE_MOISTURE_SENSOR) {
    int mRaw = analogRead(PIN_MOISTURE);
    float mVolts =
        (mRaw == 0) ? 0.0f : (analogReadMilliVolts(PIN_MOISTURE) / 1000.0f);
    Serial.printf(" - Root Moisture:      %.1f %% (Raw ADC: %d, %.3f V)\n",
                  rawMoisture, mRaw, mVolts);
  }
}

// ==========================================
// CALIBRATION & ANALOG SENSOR READ ROUTINES
// ==========================================
float readPhSensor() {
  int rawAdc = analogRead(PIN_PH_PROBE);
  float voltage =
      (rawAdc == 0) ? 0.0f : (analogReadMilliVolts(PIN_PH_PROBE) / 1000.0f);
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
  // Checking rawAdc == 0 first clamps dry-probe/dead-zone readings to 0 mV.
  int mv = (rawAdc == 0) ? 0 : analogReadMilliVolts(PIN_TDS_PROBE);

  tdsRawBuffer[tdsSampleIndex] = rawAdc;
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

float readTdsVoltage() {
  if (tdsSampleFilled == 0) {
    sampleTdsSensor();
  }
  return getMedianNum(tdsSampleBuffer, tdsSampleFilled) / 1000.0f;
}

float calculateTdsFromVoltage(float averageVoltage, float waterTempC) {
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

float readTdsSensor(float waterTempC) {
  return calculateTdsFromVoltage(readTdsVoltage(), waterTempC);
}

float readWaterTempSensor() {
  // TODO: Replace with real DS18B20 reading (OneWire & DallasTemperature)
  // and set ENABLE_WATER_TEMP_SENSOR to true once wired.
  return 0.0;
}

float readWaterLevelSensor() {
  const int samples = 10;
  float totalVoltage = 0.0f;
  for (int i = 0; i < samples; i++) {
    int rawAdc = analogRead(PIN_WATER_LEVEL);
    totalVoltage +=
        (rawAdc == 0) ? 0.0f : (analogReadMilliVolts(PIN_WATER_LEVEL) / 1000.0f);
  }
  float voltage = totalVoltage / samples;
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
  int rawAdc = analogRead(PIN_DO_PROBE);
  float voltage =
      (rawAdc == 0) ? 0.0f : (analogReadMilliVolts(PIN_DO_PROBE) / 1000.0f);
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
  const int samples = 10;
  float totalVoltage = 0.0f;
  for (int i = 0; i < samples; i++) {
    int rawAdc = analogRead(PIN_MOISTURE);
    totalVoltage +=
        (rawAdc == 0) ? 0.0f : (analogReadMilliVolts(PIN_MOISTURE) / 1000.0f);
  }
  float voltage = totalVoltage / samples;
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
