import type {
  Alert,
  AlertLog,
  AutomationSchedule,
  CircuitLayoutDto,
  Device,
  DeviceCommand,
  DeviceStatus,
  GrowthObservation,
  HydroSystem,
  Schedule,
  SensorData,
  SensorReading,
  SimulatedNodeState,
  SimulatedPinState,
  SimulatorPinPatch,
  SimulatorSerialLog,
  SystemSettings,
  SystemStats,
  SystemType,
} from './types';
import {
  mockDevices,
  mockCommands,
  mockAlerts,
  mockSchedules,
  generateSensorHistory,
  generateReadingAtTime,
} from './mock-data';

const FALLBACK_BACKEND_URL = 'http://localhost:5119';

function isLocalhostHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

export function getDefaultBackendUrl(): string {
  const envUrl = (process.env.NEXT_PUBLIC_API_URL || '').trim();
  if (envUrl) {
    return envUrl;
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    // When running Next.js dev server on port 3000 (including LAN phone access),
    // target the ASP.NET Core backend on port 5119 on the same host.
    if (window.location.port === '3000') {
      return `${window.location.protocol}//${window.location.hostname}:5119`;
    }
    // Unified hosting (Azure App Service / ASP.NET Core wwwroot): same origin.
    return window.location.origin;
  }
  return FALLBACK_BACKEND_URL;
}

export const DEFAULT_SETTINGS: SystemSettings = {
  backendUrl: FALLBACK_BACKEND_URL,
  useMock: false,
  calibrationPhOffset: 0.0,
  calibrationTdsFactor: 1.0,
  phMin: 5.5,
  phMax: 6.5,
  tdsMin: 800,
  tdsMax: 1200,
  tempMin: 18.0,
  tempMax: 23.0,
  waterLevelMin: 70,
  humidityMin: 50,
  humidityMax: 70,
};

export function normalizeBaseUrl(rawUrl?: string | null): string {
  const fallback = getDefaultBackendUrl();
  const candidate = (rawUrl || '').trim();
  if (!candidate) return fallback;
  let cleaned = candidate.replace(/\/+$/, '');
  if (cleaned.toLowerCase().endsWith('/api')) {
    cleaned = cleaned.slice(0, -4).replace(/\/+$/, '');
  }
  return cleaned || fallback;
}

function resolveStoredBackendUrl(storedUrl?: string | null): string {
  const candidate = (storedUrl || '').trim();
  if (!candidate) {
    return normalizeBaseUrl(getDefaultBackendUrl());
  }
  if (typeof window !== 'undefined' && !isLocalhostHost(window.location.hostname)) {
    try {
      const parsed = new URL(candidate);
      if (isLocalhostHost(parsed.hostname)) {
        return normalizeBaseUrl(getDefaultBackendUrl());
      }
    } catch {
      return normalizeBaseUrl(getDefaultBackendUrl());
    }
  }
  return normalizeBaseUrl(candidate);
}

export function getUseMock(): boolean {
  if (typeof window !== 'undefined') {
    const raw = localStorage.getItem('hf_settings');
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (typeof parsed?.useMock === 'boolean') {
          return parsed.useMock;
        }
      } catch {
        // Ignore malformed settings JSON
      }
    }
  }
  return process.env.NEXT_PUBLIC_USE_MOCK === 'true';
}

export function getBaseUrl(): string {
  if (typeof window !== 'undefined') {
    const raw = localStorage.getItem('hf_settings');
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (typeof parsed?.backendUrl === 'string' && parsed.backendUrl.trim()) {
          return resolveStoredBackendUrl(parsed.backendUrl);
        }
      } catch {
        // Ignore malformed settings JSON
      }
    }
  }
  return normalizeBaseUrl(getDefaultBackendUrl());
}

export function normalizeDevice(d: Partial<Device> & { deviceId: string }): Device {
  return {
    id: d.id,
    deviceId: d.deviceId,
    name: d.name || d.deviceId,
    system: d.system || 'NFT',
    isOnline: Boolean(d.isOnline),
    isSimulated: d.isSimulated,
    ipAddress: d.ipAddress,
    macAddress: d.macAddress,
    firmwareVersion: d.firmwareVersion,
    activeSensors: d.activeSensors,
    lastSeen: toIso(d.lastSeen),
    createdAt: d.createdAt,
    sensorReadings: Array.isArray(d.sensorReadings)
      ? d.sensorReadings
          .map(normalizeReading)
          .sort(
            (a, b) =>
              new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
          )
      : [],
    commands: Array.isArray(d.commands) ? d.commands.map(normalizeCommand) : [],
  };
}

async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const url = `${getBaseUrl()}${path}`;
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options?.headers,
    },
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(
      `API Error: ${response.status} ${response.statusText}${detail ? ` — ${detail}` : ''}`
    );
  }
  if (response.status === 204) {
    return undefined as T;
  }
  const text = await response.text();
  if (!text) {
    return undefined as T;
  }
  return JSON.parse(text) as T;
}

// The backend stores UTC timestamps but serializes them without a "Z" suffix,
// which browsers would otherwise parse as local time.
function toIso(value?: string | null): string {
  if (!value) return new Date().toISOString();
  return /(Z|[+-]\d{2}:?\d{2})$/.test(value) ? value : `${value}Z`;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function normalizeReading(r: any): SensorReading {
  return {
    ...r,
    id: String(r.id),
    timestamp: toIso(r.timestamp),
    moisture: r.moisture ?? r.sensorValue,
    pumpState: r.pumpState === 'on' ? 'on' : 'off',
    ledState: r.ledState === 'on' ? 'on' : 'off',
  };
}

function normalizeCommand(c: any): DeviceCommand {
  return {
    ...c,
    id: String(c.id),
    createdAt: toIso(c.createdAt),
    executedAt: c.executedAt ? toIso(c.executedAt) : undefined,
  };
}

/* eslint-enable @typescript-eslint/no-explicit-any */


// Initialize LocalStorage Mock Database
function initMockDb() {
  if (typeof window === 'undefined') return;

  if (!localStorage.getItem('hydroflow_devices')) {
    localStorage.setItem('hydroflow_devices', JSON.stringify(mockDevices));
  }
  if (!localStorage.getItem('hydroflow_commands')) {
    localStorage.setItem('hydroflow_commands', JSON.stringify(mockCommands));
  }
  if (!localStorage.getItem('hydroflow_alerts')) {
    localStorage.setItem('hydroflow_alerts', JSON.stringify(mockAlerts));
  }
  if (!localStorage.getItem('hydroflow_schedules')) {
    localStorage.setItem('hydroflow_schedules', JSON.stringify(mockSchedules));
  }
}

function getStoredItem<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  initMockDb();
  const data = localStorage.getItem(key);
  if (!data) return fallback;
  try {
    return JSON.parse(data) as T;
  } catch {
    return fallback;
  }
}

function setStoredItem<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(key, JSON.stringify(value));
}

// Override simulated telemetry readings based on user manual commands and calibration settings
function applyCommandOverrides(deviceId: string, readings: SensorReading[]): SensorReading[] {
  const commands = getStoredItem<DeviceCommand[]>('hydroflow_commands', []);
  const settings = getSettings();
  const phOffset = Number.isFinite(settings.calibrationPhOffset)
    ? settings.calibrationPhOffset
    : 0;
  const tdsFactor = Number.isFinite(settings.calibrationTdsFactor)
    ? settings.calibrationTdsFactor
    : 1;

  const deviceCommands = commands
    .filter((c) => (c.deviceId === deviceId || c.deviceId === 'all') && c.status === 'Executed')
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  return readings.map((reading) => {
    const readingTime = new Date(reading.timestamp).getTime();

    const activeLedCmd =
      deviceCommands.length > 0
        ? [...deviceCommands]
            .reverse()
            .find((c) => c.commandType === 'led' && new Date(c.createdAt).getTime() <= readingTime)
        : undefined;

    const activePumpCmd =
      deviceCommands.length > 0
        ? [...deviceCommands]
            .reverse()
            .find(
              (c) =>
                (c.commandType === 'pump' || c.commandType === 'pump_duration') &&
                new Date(c.createdAt).getTime() <= readingTime
            )
        : undefined;

    const updatedReading: SensorReading = {
      ...reading,
      ph: Number((reading.ph + phOffset).toFixed(2)),
      tds: Number((reading.tds * tdsFactor).toFixed(1)),
    };

    if (activeLedCmd) {
      updatedReading.ledState = activeLedCmd.commandValue === 'on' ? 'on' : 'off';
    }
    if (activePumpCmd) {
      if (activePumpCmd.commandType === 'pump_duration') {
        const cmdTime = new Date(activePumpCmd.createdAt).getTime();
        const durationMs = (parseInt(activePumpCmd.commandValue, 10) || 0) * 1000;
        updatedReading.pumpState =
          readingTime >= cmdTime && readingTime <= cmdTime + durationMs ? 'on' : 'off';
      } else {
        updatedReading.pumpState = activePumpCmd.commandValue === 'on' ? 'on' : 'off';
      }
    }

    return updatedReading;
  });
}

// ==========================================
// DEVICES & TELEMETRY
// ==========================================

export async function getDevices(): Promise<Device[]> {
  if (getUseMock()) {
    const devices = getStoredItem<Device[]>('hydroflow_devices', mockDevices);
    return Promise.all(
      devices.map(async (d) => {
        const latest = await getLatestReading(d.deviceId);
        return normalizeDevice({
          ...d,
          lastSeen: d.isOnline ? new Date().toISOString() : d.lastSeen,
          sensorReadings: [latest],
        });
      })
    );
  }
  const devices = await apiFetch<Device[]>('/api/devices');
  return Array.isArray(devices) ? devices.map(normalizeDevice) : [];
}

export async function getDeviceById(deviceId: string): Promise<Device | null> {
  if (getUseMock()) {
    const devices = getStoredItem<Device[]>('hydroflow_devices', mockDevices);
    const found = devices.find((d) => d.deviceId === deviceId);
    if (!found) return null;

    const history = await getSensorHistory(deviceId, 24);
    const commands = await getCommands(deviceId);

    return normalizeDevice({
      ...found,
      lastSeen: found.isOnline ? new Date().toISOString() : found.lastSeen,
      sensorReadings: history,
      commands,
    });
  }
  try {
    const device = await apiFetch<Device | null>(`/api/devices/${encodeURIComponent(deviceId)}`);
    return device ? normalizeDevice(device) : null;
  } catch (err) {
    if (err instanceof Error && err.message.includes('404')) {
      return null;
    }
    throw err;
  }
}

export async function updateDevice(
  deviceId: string,
  data: { name: string; system: string }
): Promise<Device> {
  if (getUseMock()) {
    const devices = getStoredItem<Device[]>('hydroflow_devices', mockDevices);
    let updatedDevice: Device | null = null;
    const next = devices.map((d) => {
      if (d.deviceId === deviceId) {
        updatedDevice = normalizeDevice({ ...d, name: data.name, system: data.system });
        return updatedDevice;
      }
      return d;
    });
    setStoredItem('hydroflow_devices', next);
    if (!updatedDevice) {
      throw new Error(`Device ${deviceId} not found`);
    }
    return updatedDevice;
  }
  const updated = await apiFetch<Device>(`/api/devices/${encodeURIComponent(deviceId)}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
  return normalizeDevice(updated);
}

export async function deleteDevice(deviceId: string): Promise<void> {
  if (getUseMock()) {
    const devices = getStoredItem<Device[]>('hydroflow_devices', mockDevices);
    setStoredItem(
      'hydroflow_devices',
      devices.filter((d) => d.deviceId !== deviceId)
    );
    return;
  }
  await apiFetch<void>(`/api/devices/${encodeURIComponent(deviceId)}`, {
    method: 'DELETE',
  });
}

export async function getLatestReading(deviceId: string): Promise<SensorReading> {
  if (getUseMock()) {
    const rawReading = generateReadingAtTime(deviceId, new Date());
    const [overridden] = applyCommandOverrides(deviceId, [rawReading]);
    return overridden;
  }
  return apiFetch<SensorReading>(`/api/devices/${encodeURIComponent(deviceId)}/telemetry/latest`);
}

export async function getSensorHistory(deviceId: string, hours = 24): Promise<SensorReading[]> {
  if (getUseMock()) {
    const rawHistory = generateSensorHistory(deviceId, hours, 120);
    return applyCommandOverrides(deviceId, rawHistory);
  }
  return apiFetch<SensorReading[]>(
    `/api/devices/${encodeURIComponent(deviceId)}/telemetry?hours=${hours}`
  );
}

// ==========================================
// COMMANDS
// ==========================================

export async function queueCommand(
  deviceId: string,
  commandType: DeviceCommand['commandType'],
  commandValue: string
): Promise<DeviceCommand> {
  if (getUseMock()) {
    const devices = getStoredItem<Device[]>('hydroflow_devices', mockDevices);
    const targetDevice = devices.find((d) => d.deviceId === deviceId);

    const newCommand: DeviceCommand = {
      id: `cmd-${Math.random().toString(36).slice(2, 11)}`,
      deviceId,
      commandType,
      commandValue,
      status: 'Pending',
      createdAt: new Date().toISOString(),
    };

    if (deviceId !== 'all' && !targetDevice) {
      newCommand.status = 'Failed';
      newCommand.response = 'Target device not found';
      return newCommand;
    }

    if (targetDevice && !targetDevice.isOnline) {
      newCommand.status = 'Failed';
      newCommand.executedAt = new Date().toISOString();
      newCommand.response = 'Device offline';

      const commands = getStoredItem<DeviceCommand[]>('hydroflow_commands', mockCommands);
      setStoredItem('hydroflow_commands', [newCommand, ...commands]);
      return newCommand;
    }

    newCommand.status = 'Executed';
    newCommand.executedAt = new Date().toISOString();
    newCommand.response = 'Executed in mock mode';

    const commands = getStoredItem<DeviceCommand[]>('hydroflow_commands', mockCommands);
    setStoredItem('hydroflow_commands', [newCommand, ...commands]);

    return newCommand;
  }

  return apiFetch<DeviceCommand>(`/api/devices/${encodeURIComponent(deviceId)}/commands`, {
    method: 'POST',
    body: JSON.stringify({ commandType, commandValue }),
  });
}

export async function getCommands(deviceId?: string): Promise<DeviceCommand[]> {
  if (getUseMock()) {
    const commands = getStoredItem<DeviceCommand[]>('hydroflow_commands', mockCommands);
    return deviceId ? commands.filter((c) => c.deviceId === deviceId) : commands;
  }
  const path = deviceId
    ? `/api/devices/${encodeURIComponent(deviceId)}/commands`
    : '/api/commands/queue';
  return apiFetch<DeviceCommand[]>(path);
}

export async function fetchCommandsQueue(): Promise<DeviceCommand[]> {
  if (getUseMock()) {
    return getActiveCommandsQueue();
  }
  const data = await apiFetch<DeviceCommand[]>('/api/commands/queue');
  setStoredItem('hydroflow_commands', data);
  return data;
}

export function getActiveCommandsQueue(): DeviceCommand[] {
  return getStoredItem<DeviceCommand[]>('hydroflow_commands', mockCommands);
}

export async function clearActiveCommandsQueue(): Promise<void> {
  setStoredItem('hydroflow_commands', []);
  if (!getUseMock()) {
    await apiFetch<void>('/api/commands/queue', { method: 'DELETE' });
  }
}

// ==========================================
// ALERTS
// ==========================================

export async function fetchAlerts(): Promise<AlertLog[]> {
  if (getUseMock()) {
    return getAlerts();
  }
  const data = await apiFetch<AlertLog[]>('/api/alerts');
  setStoredItem('hydroflow_alerts', data);
  return data;
}

export function getAlerts(): AlertLog[] {
  return getStoredItem<AlertLog[]>('hydroflow_alerts', mockAlerts);
}

export async function dismissAlert(alertId: string): Promise<void> {
  const alerts = getStoredItem<AlertLog[]>('hydroflow_alerts', mockAlerts);
  const updated = alerts.map((a) =>
    a.id === alertId ? { ...a, resolved: true, resolvedAt: new Date().toISOString() } : a
  );
  setStoredItem('hydroflow_alerts', updated);

  if (!getUseMock()) {
    await apiFetch<void>(`/api/alerts/${encodeURIComponent(alertId)}/resolve`, {
      method: 'POST',
    });
  }
}

export async function clearResolvedAlerts(): Promise<void> {
  const alerts = getStoredItem<AlertLog[]>('hydroflow_alerts', mockAlerts);
  const updated = alerts.filter((a) => !a.resolved);
  setStoredItem('hydroflow_alerts', updated);

  if (!getUseMock()) {
    await apiFetch<void>('/api/alerts/resolved', { method: 'DELETE' });
  }
}

// ==========================================
// SCHEDULES
// ==========================================

export async function fetchSchedules(): Promise<AutomationSchedule[]> {
  if (getUseMock()) {
    return getSchedules();
  }
  const data = await apiFetch<AutomationSchedule[]>('/api/schedules');
  setStoredItem('hydroflow_schedules', data);
  return data;
}

export function getSchedules(): AutomationSchedule[] {
  return getStoredItem<AutomationSchedule[]>('hydroflow_schedules', mockSchedules);
}

export async function toggleSchedule(id: string, active: boolean): Promise<void> {
  const schedules = getStoredItem<AutomationSchedule[]>('hydroflow_schedules', mockSchedules);
  const updated = schedules.map((s) => (s.id === id ? { ...s, active } : s));
  setStoredItem('hydroflow_schedules', updated);

  if (!getUseMock()) {
    const target = updated.find((s) => s.id === id);
    await apiFetch<AutomationSchedule>(`/api/schedules/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(target ?? { id, active }),
    });
  }
}

export async function addSchedule(
  newSch: Omit<AutomationSchedule, 'id'>
): Promise<AutomationSchedule> {
  const schedules = getStoredItem<AutomationSchedule[]>('hydroflow_schedules', mockSchedules);

  if (getUseMock()) {
    const created: AutomationSchedule = {
      ...newSch,
      id: `sch-${Math.random().toString(36).slice(2, 11)}`,
    };
    setStoredItem('hydroflow_schedules', [...schedules, created]);
    return created;
  }

  const created = await apiFetch<AutomationSchedule>('/api/schedules', {
    method: 'POST',
    body: JSON.stringify(newSch),
  });
  setStoredItem('hydroflow_schedules', [...schedules, created]);
  return created;
}

export async function deleteSchedule(id: string): Promise<void> {
  const schedules = getStoredItem<AutomationSchedule[]>('hydroflow_schedules', mockSchedules);
  setStoredItem(
    'hydroflow_schedules',
    schedules.filter((s) => s.id !== id)
  );

  if (!getUseMock()) {
    await apiFetch<void>(`/api/schedules/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }
}

// ==========================================
// SETTINGS
// ==========================================

export function getSettings(): SystemSettings {
  const stored = getStoredItem<Partial<SystemSettings>>('hf_settings', DEFAULT_SETTINGS);
  const merged: SystemSettings = {
    ...DEFAULT_SETTINGS,
    ...stored,
    useMock:
      typeof stored?.useMock === 'boolean'
        ? stored.useMock
        : process.env.NEXT_PUBLIC_USE_MOCK === 'true',
    backendUrl: resolveStoredBackendUrl(stored?.backendUrl),
  };
  return merged;
}

export async function fetchSettings(): Promise<SystemSettings> {
  const local = getSettings();
  if (getUseMock()) {
    return local;
  }
  const remote = await apiFetch<Partial<SystemSettings>>('/api/settings');
  const merged: SystemSettings = {
    ...local,
    ...remote,
    backendUrl: local.backendUrl,
    useMock: local.useMock,
  };
  setStoredItem('hf_settings', merged);
  return merged;
}

export async function updateSettings(
  newSettings: Partial<SystemSettings>
): Promise<SystemSettings> {
  const current = getSettings();
  const updated: SystemSettings = {
    ...current,
    ...newSettings,
    backendUrl: normalizeBaseUrl(
      newSettings.backendUrl !== undefined ? newSettings.backendUrl : current.backendUrl
    ),
  };
  setStoredItem('hf_settings', updated);

  if (!updated.useMock) {
    await apiFetch<SystemSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(updated),
    });
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('hf:settings-changed', { detail: updated }));
  }

  return updated;
}

// ==========================================
// STATS & CSV
// ==========================================

export async function getSystemStats(): Promise<SystemStats> {
  if (getUseMock()) {
    const devices = getStoredItem<Device[]>('hydroflow_devices', mockDevices);
    const onlineDevs = devices.filter((d) => d.isOnline);

    const latestReadings = await Promise.all(
      onlineDevs.map((d) => getLatestReading(d.deviceId))
    );

    const validPh = latestReadings.map((r) => r.ph).filter((v) => v !== undefined);
    const validTds = latestReadings.map((r) => r.tds).filter((v) => v !== undefined);
    const validTemp = latestReadings.map((r) => r.temperature).filter((v) => v !== undefined);
    const validDo = latestReadings.map((r) => r.dissolvedOxygen).filter((v) => v !== undefined);

    const avg = (arr: number[]) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);

    return {
      totalSystems: devices.length,
      activeSystems: onlineDevs.length,
      alertSystems: getAlerts().filter((a) => !a.resolved).length,
      onlineDevices: onlineDevs.length,
      offlineDevices: devices.length - onlineDevs.length,
      averagePh: avg(validPh),
      averageTds: avg(validTds),
      averageWaterTemp: avg(validTemp),
      averageDissolvedOxygen: avg(validDo),
    };
  }
  const raw = await apiFetch<Record<string, number | null>>('/api/stats');
  return {
    ...raw,
    averagePh: raw.averagePh ?? 0,
    averageTds: raw.averageTds ?? 0,
    averageWaterTemp: raw.averageWaterTemp ?? 0,
    averageDissolvedOxygen: raw.averageDissolvedOxygen ?? 0
  } as SystemStats;
}

export function generateCsvExport(device: Device): string {
  const readings = device.sensorReadings || [];
  const headers = [
    'Timestamp',
    'pH',
    'TDS (ppm)',
    'Water Temp (°C)',
    'Water Level (%)',
    'Dissolved Oxygen (mg/L)',
    'Ambient Temp (°C)',
    'Humidity (%)',
    'Pump State',
    'LED State',
  ];

  const rows = readings.map((r) => [
    r.timestamp,
    r.ph,
    r.tds,
    r.temperature,
    r.waterLevel,
    r.dissolvedOxygen,
    r.ambientTemp,
    r.humidity,
    r.pumpState,
    r.ledState,
  ]);

  return [
    headers.join(','),
    ...rows.map((row) =>
      row.map((val) => (typeof val === 'string' ? `"${val.replace(/"/g, '""')}"` : val)).join(',')
    ),
  ].join('\n');
}

// ==========================================
// CIRCUIT LAYOUT
// ==========================================

export async function getCircuitLayout(deviceId: string): Promise<CircuitLayoutDto | null> {
  if (getUseMock()) {
    if (typeof window === 'undefined') return null;
    const data = localStorage.getItem(`hf_circuit_backend_${deviceId}`);
    return data ? (JSON.parse(data) as CircuitLayoutDto) : null;
  }
  try {
    return await apiFetch<CircuitLayoutDto>(`/api/circuit/${encodeURIComponent(deviceId)}`);
  } catch {
    return null;
  }
}

export async function saveCircuitLayout(
  deviceId: string,
  componentsJson: string,
  wiresJson: string
): Promise<CircuitLayoutDto> {
  const payload: CircuitLayoutDto = {
    deviceId,
    componentsJson,
    wiresJson,
    updatedAt: new Date().toISOString(),
  };
  if (getUseMock()) {
    if (typeof window !== 'undefined') {
      localStorage.setItem(`hf_circuit_backend_${deviceId}`, JSON.stringify(payload));
    }
    return payload;
  }
  return apiFetch<CircuitLayoutDto>(`/api/circuit/${encodeURIComponent(deviceId)}`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// ==========================================
// GROWTH OBSERVATIONS
// ==========================================

const defaultGrowthObservations: GrowthObservation[] = [
  {
    id: 'obs-1',
    date: new Date().toISOString().split('T')[0],
    plantName: 'Butterhead Lettuce (NFT-A)',
    stage: 'Vegetative',
    heightCm: 12.5,
    health: 'Excellent',
    notes: 'Strong root development, vibrant green leaves with no tip burn.',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'obs-2',
    date: new Date(Date.now() - 86400000).toISOString().split('T')[0],
    plantName: 'Sweet Basil (DWC-B)',
    stage: 'Seedling',
    heightCm: 4.2,
    health: 'Good',
    notes: 'First true leaves expanding well. Adjusted LED height slightly.',
    createdAt: new Date(Date.now() - 86400000).toISOString(),
  },
];

export async function getGrowthObservations(): Promise<GrowthObservation[]> {
  if (getUseMock()) {
    return getStoredItem<GrowthObservation[]>('hydroflow_growth_logs', defaultGrowthObservations);
  }
  const data = await apiFetch<GrowthObservation[]>('/api/growth');
  setStoredItem('hydroflow_growth_logs', data);
  return data;
}

export async function addGrowthObservation(
  obs: Omit<GrowthObservation, 'id' | 'createdAt'>
): Promise<GrowthObservation> {
  if (getUseMock()) {
    const current = getStoredItem<GrowthObservation[]>(
      'hydroflow_growth_logs',
      defaultGrowthObservations
    );
    const created: GrowthObservation = {
      ...obs,
      id: `obs-${Math.random().toString(36).slice(2, 11)}`,
      createdAt: new Date().toISOString(),
    };
    setStoredItem('hydroflow_growth_logs', [created, ...current]);
    return created;
  }

  const created = await apiFetch<GrowthObservation>('/api/growth', {
    method: 'POST',
    body: JSON.stringify(obs),
  });
  const current = getStoredItem<GrowthObservation[]>('hydroflow_growth_logs', []);
  setStoredItem('hydroflow_growth_logs', [created, ...current]);
  return created;
}

export async function deleteGrowthObservation(id: string): Promise<void> {
  const current = getStoredItem<GrowthObservation[]>(
    'hydroflow_growth_logs',
    defaultGrowthObservations
  );
  setStoredItem(
    'hydroflow_growth_logs',
    current.filter((o) => o.id !== id)
  );

  if (!getUseMock()) {
    await apiFetch<void>(`/api/growth/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }
}

// ==========================================
// HARDWARE SIMULATOR API
// ==========================================

export async function getSimulatorNodes(): Promise<SimulatedNodeState[]> {
  if (getUseMock()) {
    return [];
  }
  return apiFetch<SimulatedNodeState[]>('/api/simulator/nodes');
}

export async function createSimulatorNode(payload: {
  deviceId?: string;
  name: string;
  system?: string;
  sensorIntervalMs?: number;
  closedLoopPhysics?: boolean;
}): Promise<SimulatedNodeState> {
  if (getUseMock()) {
    throw new Error('Hardware Simulator requires Live Backend API Mode.');
  }
  return apiFetch<SimulatedNodeState>('/api/simulator/nodes', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function startSimulatorNode(deviceId: string): Promise<SimulatedNodeState> {
  if (getUseMock()) {
    throw new Error('Hardware Simulator requires Live Backend API Mode.');
  }
  return apiFetch<SimulatedNodeState>(
    `/api/simulator/nodes/${encodeURIComponent(deviceId)}/start`,
    { method: 'POST' }
  );
}

export async function stopSimulatorNode(deviceId: string): Promise<SimulatedNodeState> {
  if (getUseMock()) {
    throw new Error('Hardware Simulator requires Live Backend API Mode.');
  }
  return apiFetch<SimulatedNodeState>(
    `/api/simulator/nodes/${encodeURIComponent(deviceId)}/stop`,
    { method: 'POST' }
  );
}

export async function triggerSimulatorSample(deviceId: string): Promise<SimulatedNodeState> {
  if (getUseMock()) {
    throw new Error('Hardware Simulator requires Live Backend API Mode.');
  }
  return apiFetch<SimulatedNodeState>(
    `/api/simulator/nodes/${encodeURIComponent(deviceId)}/sample`,
    { method: 'POST' }
  );
}

export async function updateSimulatorPins(
  deviceId: string,
  patch: SimulatorPinPatch
): Promise<SimulatedNodeState> {
  if (getUseMock()) {
    throw new Error('Hardware Simulator requires Live Backend API Mode.');
  }
  return apiFetch<SimulatedNodeState>(
    `/api/simulator/nodes/${encodeURIComponent(deviceId)}/pins`,
    {
      method: 'PUT',
      body: JSON.stringify(patch),
    }
  );
}

export async function deleteSimulatorNode(deviceId: string): Promise<void> {
  if (getUseMock()) {
    throw new Error('Hardware Simulator requires Live Backend API Mode.');
  }
  await apiFetch<void>(
    `/api/simulator/nodes/${encodeURIComponent(deviceId)}`,
    { method: 'DELETE' }
  );
}

export async function applySimulatorPreset(
  deviceId: string,
  preset: string
): Promise<SimulatedNodeState> {
  if (getUseMock()) {
    throw new Error('Hardware Simulator requires Live Backend API Mode.');
  }
  return apiFetch<SimulatedNodeState>(
    `/api/simulator/nodes/${encodeURIComponent(deviceId)}/preset`,
    {
      method: 'POST',
      body: JSON.stringify({ preset }),
    }
  );
}

export async function getSimulatorLogs(deviceId?: string): Promise<SimulatorSerialLog[]> {
  if (getUseMock()) {
    return [];
  }
  const query = deviceId ? `?deviceId=${encodeURIComponent(deviceId)}` : '';
  return apiFetch<SimulatorSerialLog[]>(`/api/simulator/logs${query}`);
}

export async function clearSimulatorLogs(deviceId?: string): Promise<void> {
  if (getUseMock()) {
    return;
  }
  const query = deviceId ? `?deviceId=${encodeURIComponent(deviceId)}` : '';
  await apiFetch<void>(`/api/simulator/logs${query}`, { method: 'DELETE' });
}

export const api = {
  normalizeBaseUrl,
  normalizeDevice,
  getUseMock,
  getBaseUrl,
  getDevices,
  getDeviceById,
  updateDevice,
  deleteDevice,
  getLatestReading,
  getSensorHistory,
  queueCommand,
  getCommands,
  fetchCommandsQueue,
  getActiveCommandsQueue,
  clearActiveCommandsQueue,
  fetchAlerts,
  getAlerts,
  dismissAlert,
  clearResolvedAlerts,
  fetchSchedules,
  getSchedules,
  toggleSchedule,
  addSchedule,
  deleteSchedule,
  fetchSettings,
  getSettings,
  updateSettings,
  getSystemStats,
  generateCsvExport,
  getCircuitLayout,
  saveCircuitLayout,
  getGrowthObservations,
  addGrowthObservation,
  deleteGrowthObservation,
  getSimulatorNodes,
  createSimulatorNode,
  startSimulatorNode,
  stopSimulatorNode,
  triggerSimulatorSample,
  updateSimulatorPins,
  deleteSimulatorNode,
  applySimulatorPreset,
  getSimulatorLogs,
  clearSimulatorLogs,
};

export type {
  Alert,
  AlertLog,
  AutomationSchedule,
  CircuitLayoutDto,
  Device,
  DeviceCommand,
  DeviceStatus,
  GrowthObservation,
  HydroSystem,
  Schedule,
  SensorData,
  SensorReading,
  SimulatedNodeState,
  SimulatedPinState,
  SimulatorPinPatch,
  SimulatorSerialLog,
  SystemSettings,
  SystemStats,
  SystemType,
};
