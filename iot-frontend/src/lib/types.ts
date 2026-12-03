export type SystemType = 'NFT' | 'DWC' | 'DUTCH_BUCKET' | 'DRIP' | 'AEROPONICS' | 'POLYHOUSE';
export type DeviceStatus = 'ONLINE' | 'OFFLINE' | 'MAINTENANCE';

export interface SystemSettings {
  backendUrl: string;
  useMock: boolean;
  calibrationPhOffset: number;
  calibrationTdsFactor: number;
  phMin: number;
  phMax: number;
  tdsMin: number;
  tdsMax: number;
  tempMin: number;
  tempMax: number;
  waterLevelMin: number;
  humidityMin: number;
  humidityMax: number;
}

export interface AutomationSchedule {
  id: string;
  name: string;
  description: string;
  type: 'watering' | 'lighting' | 'nutrient';
  timeStart: string;
  timeEnd?: string;
  duration?: number; // minutes
  active: boolean;
  targetDevice: string;
}

// Aliases for compatibility
export type Schedule = AutomationSchedule;

export interface Device {
  id?: number;
  deviceId: string;
  name: string;
  system: string;
  isOnline: boolean;
  isSimulated?: boolean;
  ipAddress?: string;
  macAddress?: string;
  firmwareVersion?: string;
  activeSensors?: string;
  lastSeen: string; // ISO UTC string
  createdAt?: string; // ISO UTC string
  sensorReadings: SensorReading[];
  commands: DeviceCommand[];
}

export interface SensorReading {
  id: number | string;
  deviceId: string;
  timestamp: string; // ISO UTC string
  receivedAt?: string;
  ph: number;
  tds: number;
  temperature: number; // waterTemp (in °C)
  waterLevel: number; // % (0-100)
  dissolvedOxygen: number; // mg/L
  ambientTemp: number; // greenhouse temp
  humidity: number; // air humidity %
  sensorValue?: number;
  moisture?: number; // drip root zone moisture %
  pumpState: 'on' | 'off';
  ledState: 'on' | 'off';
  activeSensors?: string;
}

// Aliases for compatibility
export type SensorData = SensorReading;

export interface DeviceCommand {
  id: number | string;
  deviceId: string;
  commandType: 'led' | 'pump' | 'restart' | 'pump_duration' | 'sensor_interval' | 'gpio_write';
  commandValue: string;
  status: 'Executed' | 'Pending' | 'Failed' | 'Sent';
  createdAt: string; // ISO UTC string
  executedAt?: string | null; // ISO UTC string
  response?: string;
}

export interface HydroSystem {
  id: string;
  name: string;
  type: SystemType;
  description: string;
  status: 'ACTIVE' | 'INACTIVE' | 'ALERT';
  cropType: string;
  plantedAt: string; // ISO string
  capacity: number; // Liters
  deviceId?: string;
}

export interface AlertLog {
  id: string;
  deviceId: string;
  deviceName: string;
  severity: 'critical' | 'warning' | 'info';
  message: string;
  timestamp: string; // ISO UTC string
  resolved: boolean;
  resolvedAt?: string | null; // ISO UTC string
  sensorType?: 'ph' | 'tds' | 'waterTemp' | 'waterLevel' | 'dissolvedOxygen' | 'humidity' | 'connection' | 'pump' | 'general';
  value?: number | null;
}

// Aliases for compatibility
export type Alert = AlertLog;

export interface SystemStats {
  totalSystems: number;
  activeSystems: number;
  alertSystems: number;
  onlineDevices: number;
  offlineDevices: number;
  averagePh: number;
  averageTds: number;
  averageWaterTemp: number;
  averageDissolvedOxygen: number;
}

export interface GrowthObservation {
  id: string;
  date: string; // YYYY-MM-DD
  plantName: string;
  stage: 'Seedling' | 'Vegetative' | 'Flowering' | 'Fruiting' | 'Harvest';
  heightCm?: number | null;
  health: 'Excellent' | 'Good' | 'Fair' | 'Poor';
  notes: string;
  createdAt: string;
}

export interface CircuitLayoutDto {
  deviceId: string;
  componentsJson: string;
  wiresJson: string;
  updatedAt: string;
}

export interface SimulatedPinState {
  gpio: number;
  label: string;
  role: string;
  mode: 'ADC_INPUT' | 'DIGITAL_INPUT' | 'DIGITAL_OUTPUT';
  sensorKey?: string | null;
  enabled: boolean;
  voltage: number;
  adcRaw: number;
  digitalHigh: boolean;
  engineeringValue: number;
  unit: string;
}

export interface SimulatedNodeState {
  deviceId: string;
  name: string;
  system: string;
  isRunning: boolean;
  closedLoopPhysics: boolean;
  sensorIntervalMs: number;
  ph: number;
  tds: number;
  temperature: number;
  waterLevel: number;
  dissolvedOxygen: number;
  ambientTemp: number;
  humidity: number;
  moisture: number;
  enablePh: boolean;
  enableTds: boolean;
  enableWaterTemp: boolean;
  enableWaterLevel: boolean;
  enableDo: boolean;
  enableAmbientTemp: boolean;
  enableHumidity: boolean;
  enableMoisture: boolean;
  ledState: 'on' | 'off';
  pumpState: 'on' | 'off';
  pumpRemainingSeconds: number;
  uptimeSeconds: number;
  txCount: number;
  rxCommandCount: number;
  lastTelemetryAt?: string | null;
  pins: SimulatedPinState[];
}

export interface SimulatorPinPatch {
  ph?: number;
  tds?: number;
  temperature?: number;
  waterLevel?: number;
  dissolvedOxygen?: number;
  ambientTemp?: number;
  humidity?: number;
  moisture?: number;
  enablePh?: boolean;
  enableTds?: boolean;
  enableWaterTemp?: boolean;
  enableWaterLevel?: boolean;
  enableDo?: boolean;
  enableAmbientTemp?: boolean;
  enableHumidity?: boolean;
  enableMoisture?: boolean;
  ledState?: 'on' | 'off';
  pumpState?: 'on' | 'off';
  sensorIntervalMs?: number;
  closedLoopPhysics?: boolean;
  pushImmediately?: boolean;
}

export interface SimulatorSerialLog {
  id: number;
  deviceId: string;
  timestamp: string;
  level: 'INFO' | 'CMD' | 'RELAY' | 'WARN' | 'ERR';
  line: string;
}

export interface CropStageRecipe {
  stage: 'Seedling' | 'Vegetative' | 'Flowering' | 'Fruiting' | 'Harvest';
  ecMin: number;
  ecMax: number;
  tdsMin: number;
  tdsMax: number;
  phMin: number;
  phMax: number;
  tempMin: number;
  tempMax: number;
  humidityMin: number;
  humidityMax: number;
  waterLevelMin: number;
  vpdMin: number;
  vpdMax: number;
  dliRange: string;
  dayAirTempC: string;
  nightAirTempC: string;
  fertigationStrategy: string;
  polyhouseClimateNotes: string;
}

export interface CropProfile {
  id: string;
  name: string;
  cultivarExample: string;
  recommendedSystems: SystemType[];
  category: 'Leafy Greens' | 'Culinary Herbs' | 'Vine Fruiting' | 'Berry & Specialty';
  description: string;
  stages: CropStageRecipe[];
}
