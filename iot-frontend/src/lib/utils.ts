import { useSyncExternalStore } from 'react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { formatDistanceToNow } from 'date-fns';

const emptySubscribe = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

export function useHydrated(): boolean {
  return useSyncExternalStore(emptySubscribe, getClientSnapshot, getServerSnapshot);
}

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatRelativeTime(dateString: string | Date): string {
  try {
    const date = typeof dateString === 'string' ? new Date(dateString) : dateString;
    if (isNaN(date.getTime())) return 'unknown';
    return formatDistanceToNow(date, { addSuffix: true });
  } catch {
    return 'unknown';
  }
}

export interface SensorRange {
  minNormal: number;
  maxNormal: number;
  minWarning: number;
  maxWarning: number;
  unit: string;
}

export const SENSOR_RANGES: Record<string, SensorRange> = {
  ph: {
    minNormal: 5.5,
    maxNormal: 6.5,
    minWarning: 5.0,
    maxWarning: 7.0,
    unit: 'pH',
  },
  tds: {
    minNormal: 800,
    maxNormal: 1200,
    minWarning: 500,
    maxWarning: 1500,
    unit: 'ppm',
  },
  temperature: {
    minNormal: 18.0,
    maxNormal: 23.0,
    minWarning: 15.0,
    maxWarning: 26.0,
    unit: '°C',
  },
  waterTemp: {
    minNormal: 18.0,
    maxNormal: 23.0,
    minWarning: 15.0,
    maxWarning: 26.0,
    unit: '°C',
  },
  waterLevel: {
    minNormal: 70,
    maxNormal: 100,
    minWarning: 40,
    maxWarning: 100,
    unit: '%',
  },
  dissolvedOxygen: {
    minNormal: 6.0,
    maxNormal: 9.0,
    minWarning: 4.5,
    maxWarning: 12.0,
    unit: 'mg/L',
  },
  moisture: {
    minNormal: 40,
    maxNormal: 80,
    minWarning: 25,
    maxWarning: 90,
    unit: '%',
  },
  ambientTemp: {
    minNormal: 18.0,
    maxNormal: 28.0,
    minWarning: 15.0,
    maxWarning: 35.0,
    unit: '°C',
  },
  humidity: {
    minNormal: 50,
    maxNormal: 70,
    minWarning: 40,
    maxWarning: 80,
    unit: '%',
  },
};

export type SensorStatus = 'normal' | 'warning' | 'danger';

export function getSensorStatus(type: string, value: number | undefined): SensorStatus {
  if (value === undefined) return 'normal';
  
  const range = SENSOR_RANGES[type];
  if (!range) return 'normal';

  // For waterLevel and dissolvedOxygen, high is generally fine, low is bad.
  if (type === 'waterLevel' || type === 'dissolvedOxygen') {
    if (value >= range.minNormal) return 'normal';
    if (value >= range.minWarning) return 'warning';
    return 'danger';
  }

  // General range check
  if (value >= range.minNormal && value <= range.maxNormal) {
    return 'normal';
  } else if (value >= range.minWarning && value <= range.maxWarning) {
    return 'warning';
  } else {
    return 'danger';
  }
}

export function formatSensorValue(type: string, value: number | undefined): string {
  if (value === undefined) return 'N/A';
  
  const range = SENSOR_RANGES[type];
  const unit = range ? range.unit : '';
  
  // Format based on type
  if (type === 'ph') {
    return `${value.toFixed(1)} ${unit}`;
  } else if (type === 'tds') {
    const formatted = value > 0 && value < 100 ? value.toFixed(1) : `${Math.round(value)}`;
    return `${formatted} ${unit}`;
  } else if (type === 'temperature' || type === 'waterTemp' || type === 'ambientTemp') {
    return `${value.toFixed(1)}${unit}`;
  } else if (type === 'dissolvedOxygen') {
    return `${value.toFixed(1)} ${unit}`;
  } else {
    return `${Math.round(value)}${unit}`;
  }
}

const SENSOR_ALIASES: Record<string, string[]> = {
  ph: ['ph'],
  tds: ['tds', 'ec'],
  temperature: ['temperature', 'watertemp', 'water_temp', 'temp'],
  waterTemp: ['temperature', 'watertemp', 'water_temp', 'temp'],
  waterLevel: ['waterlevel', 'water_level', 'level'],
  dissolvedOxygen: ['dissolvedoxygen', 'dissolved_oxygen', 'do'],
  do: ['dissolvedoxygen', 'dissolved_oxygen', 'do'],
  humidity: ['humidity', 'hum'],
  ambientTemp: ['ambienttemp', 'ambient_temp', 'airtemp', 'air_temp'],
  moisture: ['moisture', 'soilmoisture', 'soil_moisture'],
};

/**
 * Checks if a sensor key is enabled based on a comma-separated activeSensors list.
 * Returns true when activeSensors is empty/unspecified for backward compatibility.
 */
export function isSensorEnabled(
  activeSensors: string | undefined | null,
  sensorKey: string
): boolean {
  if (!activeSensors || !activeSensors.trim()) return true;
  const tokens = activeSensors
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.length === 0) return true;
  const aliases = SENSOR_ALIASES[sensorKey] ?? [sensorKey.toLowerCase()];
  return aliases.some((alias) => tokens.includes(alias));
}
