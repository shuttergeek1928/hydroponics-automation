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
  float rawTds = ENABLE_TDS_SENSOR ? readTdsSensor(tdsTempC) : 0.0;
  float rawWaterLevel =
      ENABLE_WATER_LEVEL_SENSOR ? readWaterLevelSensor() : 0.0;
  float rawDO = ENABLE_DO_SENSOR ? readDissolvedOxygenSensor() : 0.0;
  float rawAmbientTemp =
      ENABLE_AMBIENT_TEMP_SENSOR ? readAmbientTempSensor() : 0.0;
  float rawHumidity = ENABLE_HUMIDITY_SENSOR ? readHumiditySensor() : 0.0;

  Serial.printf("\n[SENSORS] Uptime: %lu s\n", millis() / 1000);
  if (ENABLE_PH_SENSOR)
    Serial.printf(" - pH:                 %.2f\n", rawPh);
  if (ENABLE_TDS_SENSOR) {
    int medianRaw =
        (tdsSampleFilled > 0) ? getMedianNum(tdsRawBuffer, tdsSampleFilled)
                              : analogRead(PIN_TDS_PROBE);
    float tdsVoltage = readTdsVoltage();
    Serial.printf(" - TDS (Nutrients):    %.1f ppm (Raw ADC: %d, %.3f V, %d/%d samples)\n",
                  rawTds, medianRaw, tdsVoltage, tdsSampleFilled,
                  TDS_SAMPLE_COUNT);
  }
  if (ENABLE_WATER_TEMP_SENSOR)
    Serial.printf(" - Water Temperature:  %.1f °C\n", rawWaterTemp);
  if (ENABLE_WATER_LEVEL_SENSOR)
    Serial.printf(" - Water Level:        %.1f %%\n", rawWaterLevel);
  if (ENABLE_DO_SENSOR)
    Serial.printf(" - Dissolved Oxygen:   %.2f mg/L\n", rawDO);
  if (ENABLE_AMBIENT_TEMP_SENSOR)
    Serial.printf(" - Ambient Temp:       %.1f °C\n", rawAmbientTemp);
  if (ENABLE_HUMIDITY_SENSOR)
    Serial.printf(" - Humidity:           %.1f %% RH\n", rawHumidity);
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

  tdsRawBuffer[tdsSampleIndex] = rawAdc;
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

float readTdsVoltage() {
  if (tdsSampleFilled > 0) {
    int medianMilliVolts = getMedianNum(tdsSampleBuffer, tdsSampleFilled);
    return medianMilliVolts / 1000.0;
  }
  int rawAdc = analogRead(PIN_TDS_PROBE);
  return (rawAdc == 0) ? 0.0 : (analogReadMilliVolts(PIN_TDS_PROBE) / 1000.0);
}

float readTdsSensor(float waterTempC) {
  float averageVoltage = readTdsVoltage();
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
