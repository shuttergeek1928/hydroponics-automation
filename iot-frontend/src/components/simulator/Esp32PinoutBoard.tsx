"use client";

import React, { useState } from 'react';
import {
  Cpu,
  Droplet,
  Lightbulb,
  Zap,
  Clock,
  Activity,
  ArrowUpRight,
  Radio,
  Power,
  RefreshCw,
} from 'lucide-react';
import { api } from '@/lib/api';
import { SimulatedNodeState, SimulatedPinState } from '@/lib/types';
import { useToast } from '@/components/ui/Toast';

interface Esp32PinoutBoardProps {
  node: SimulatedNodeState;
  selectedGpio?: number | null;
  onSelectGpio?: (gpio: number) => void;
  onCommandSent?: () => void;
}

interface PinHeaderMeta {
  key: string;
  label: string;
  gpio?: number;
  kind: 'power' | 'gnd' | 'control' | 'gpio';
}

const TOP_HEADER_PINS: PinHeaderMeta[] = [
  { key: 'en', label: 'EN', kind: 'control' },
  { key: 'g36', label: 'VP/36', gpio: 36, kind: 'gpio' },
  { key: 'g39', label: 'VN/39', gpio: 39, kind: 'gpio' },
  { key: 'g34', label: 'G34', gpio: 34, kind: 'gpio' },
  { key: 'g35', label: 'G35', gpio: 35, kind: 'gpio' },
  { key: 'g32', label: 'G32', gpio: 32, kind: 'gpio' },
  { key: 'g33', label: 'G33', gpio: 33, kind: 'gpio' },
  { key: 'g25', label: 'G25', gpio: 25, kind: 'gpio' },
  { key: 'g26', label: 'G26', gpio: 26, kind: 'gpio' },
  { key: 'g27', label: 'G27', gpio: 27, kind: 'gpio' },
  { key: 'g14', label: 'G14', gpio: 14, kind: 'gpio' },
  { key: 'g12', label: 'G12', gpio: 12, kind: 'gpio' },
  { key: 'g13', label: 'G13', gpio: 13, kind: 'gpio' },
  { key: 'gnd1', label: 'GND', kind: 'gnd' },
  { key: 'vin', label: '5V', kind: 'power' },
];

const BOTTOM_HEADER_PINS: PinHeaderMeta[] = [
  { key: '3v3', label: '3V3', kind: 'power' },
  { key: 'gnd2', label: 'GND', kind: 'gnd' },
  { key: 'g15', label: 'G15', gpio: 15, kind: 'gpio' },
  { key: 'g2', label: 'G2', gpio: 2, kind: 'gpio' },
  { key: 'g4', label: 'G4', gpio: 4, kind: 'gpio' },
  { key: 'g16', label: 'G16', gpio: 16, kind: 'gpio' },
  { key: 'g17', label: 'G17', gpio: 17, kind: 'gpio' },
  { key: 'g5', label: 'G5', gpio: 5, kind: 'gpio' },
  { key: 'g18', label: 'G18', gpio: 18, kind: 'gpio' },
  { key: 'g19', label: 'G19', gpio: 19, kind: 'gpio' },
  { key: 'g21', label: 'G21', gpio: 21, kind: 'gpio' },
  { key: 'rx0', label: 'RX0', kind: 'gpio' },
  { key: 'tx0', label: 'TX0', kind: 'gpio' },
  { key: 'g22', label: 'G22', gpio: 22, kind: 'gpio' },
  { key: 'g23', label: 'G23', gpio: 23, kind: 'gpio' },
];

function formatUptime(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
  }
  return `${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
}

function buildFallbackPinMap(node: SimulatedNodeState): Map<number, SimulatedPinState> {
  const map = new Map<number, SimulatedPinState>();
  node.pins?.forEach((p) => map.set(p.gpio, p));

  const ensurePin = (pin: SimulatedPinState) => {
    if (!map.has(pin.gpio)) map.set(pin.gpio, pin);
  };

  const clampAdc = (v: number) => Math.max(0, Math.min(4095, Math.round((v / 3.3) * 4095)));
  const tdsV = Math.min(2.3, Math.max(0, (node.tds / 2000) * 2.3));
  const phV = Math.min(3.3, Math.max(0, 1.65 - (node.ph - 7.0) / 3.5));
  const levelV = (Math.min(100, Math.max(0, node.waterLevel)) / 100) * 3.3;
  const doV = Math.min(3.3, Math.max(0, (node.dissolvedOxygen * 3.0) / 16.0));
  const moistV = (Math.min(100, Math.max(0, node.moisture)) / 100) * 3.3;

  ensurePin({
    gpio: 32,
    label: 'GPIO 32',
    role: 'TDS / EC Probe',
    mode: 'ADC_INPUT',
    sensorKey: 'tds',
    enabled: node.enableTds,
    voltage: node.enableTds ? tdsV : 0,
    adcRaw: node.enableTds ? clampAdc(tdsV) : 0,
    digitalHigh: false,
    engineeringValue: node.tds,
    unit: 'ppm',
  });
  ensurePin({
    gpio: 36,
    label: 'GPIO 36',
    role: 'Analog pH Probe',
    mode: 'ADC_INPUT',
    sensorKey: 'ph',
    enabled: node.enablePh,
    voltage: node.enablePh ? phV : 0,
    adcRaw: node.enablePh ? clampAdc(phV) : 0,
    digitalHigh: false,
    engineeringValue: node.ph,
    unit: 'pH',
  });
  ensurePin({
    gpio: 34,
    label: 'GPIO 34',
    role: 'Water Level',
    mode: 'ADC_INPUT',
    sensorKey: 'waterLevel',
    enabled: node.enableWaterLevel,
    voltage: node.enableWaterLevel ? levelV : 0,
    adcRaw: node.enableWaterLevel ? clampAdc(levelV) : 0,
    digitalHigh: false,
    engineeringValue: node.waterLevel,
    unit: '%',
  });
  ensurePin({
    gpio: 35,
    label: 'GPIO 35',
    role: 'Dissolved O2',
    mode: 'ADC_INPUT',
    sensorKey: 'dissolvedOxygen',
    enabled: node.enableDo,
    voltage: node.enableDo ? doV : 0,
    adcRaw: node.enableDo ? clampAdc(doV) : 0,
    digitalHigh: false,
    engineeringValue: node.dissolvedOxygen,
    unit: 'mg/L',
  });
  ensurePin({
    gpio: 33,
    label: 'GPIO 33',
    role: 'Root Moisture',
    mode: 'ADC_INPUT',
    sensorKey: 'moisture',
    enabled: node.enableMoisture,
    voltage: node.enableMoisture ? moistV : 0,
    adcRaw: node.enableMoisture ? clampAdc(moistV) : 0,
    digitalHigh: false,
    engineeringValue: node.moisture,
    unit: '%',
  });
  ensurePin({
    gpio: 4,
    label: 'GPIO 4',
    role: 'DS18B20 Water Temp',
    mode: 'DIGITAL_INPUT',
    sensorKey: 'temperature',
    enabled: node.enableWaterTemp,
    voltage: node.enableWaterTemp ? 3.3 : 0,
    adcRaw: 0,
    digitalHigh: node.enableWaterTemp,
    engineeringValue: node.temperature,
    unit: '°C',
  });
  ensurePin({
    gpio: 15,
    label: 'GPIO 15',
    role: 'DHT22 Temp/RH',
    mode: 'DIGITAL_INPUT',
    sensorKey: 'ambientTemp',
    enabled: node.enableAmbientTemp || node.enableHumidity,
    voltage: node.enableAmbientTemp || node.enableHumidity ? 3.3 : 0,
    adcRaw: 0,
    digitalHigh: node.enableAmbientTemp || node.enableHumidity,
    engineeringValue: node.ambientTemp,
    unit: '°C',
  });
  ensurePin({
    gpio: 26,
    label: 'GPIO 26',
    role: 'Pump Relay',
    mode: 'DIGITAL_OUTPUT',
    sensorKey: 'pumpState',
    enabled: true,
    voltage: node.pumpState === 'on' ? 3.3 : 0,
    adcRaw: 0,
    digitalHigh: node.pumpState === 'on',
    engineeringValue: node.pumpState === 'on' ? 1 : 0,
    unit: '',
  });
  ensurePin({
    gpio: 2,
    label: 'GPIO 2',
    role: 'Grow / Status LED',
    mode: 'DIGITAL_OUTPUT',
    sensorKey: 'ledState',
    enabled: true,
    voltage: node.ledState === 'on' ? 3.3 : 0,
    adcRaw: 0,
    digitalHigh: node.ledState === 'on',
    engineeringValue: node.ledState === 'on' ? 1 : 0,
    unit: '',
  });

  return map;
}

export default function Esp32PinoutBoard({
  node,
  selectedGpio,
  onSelectGpio,
  onCommandSent,
}: Esp32PinoutBoardProps) {
  const { showToast } = useToast();
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const pinMap = buildFallbackPinMap(node);
  const pumpOn = node.pumpState === 'on';
  const ledOn = node.ledState === 'on';

  const sendRelayCommand = async (
    type: 'pump' | 'pump_duration' | 'led',
    value: string,
    actionKey: string,
    toastLabel: string
  ) => {
    setBusyAction(actionKey);
    try {
      await api.queueCommand(node.deviceId, type, value);
      showToast(toastLabel, 'success');
      onCommandSent?.();
    } catch {
      showToast(`Failed to send ${type} command to ${node.deviceId}`, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const renderPinReadout = (pin: SimulatedPinState) => {
    if (!pin.enabled && pin.mode !== 'DIGITAL_OUTPUT') {
      return 'DISABLED';
    }
    if (pin.mode === 'ADC_INPUT') {
      return `${pin.voltage.toFixed(2)}V · ${pin.adcRaw}`;
    }
    if (pin.mode === 'DIGITAL_OUTPUT') {
      return pin.digitalHigh ? 'HIGH (3.3V)' : 'LOW (0V)';
    }
    return pin.digitalHigh ? '1-WIRE/DATA' : 'IDLE';
  };

  const trackedGpios = [32, 36, 34, 35, 33, 4, 15, 26, 2];

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
      {/* Left: Dark Slate EDA ESP32 30-Pin Board */}
      <div className="xl:col-span-8 bg-slate-950 border border-slate-800 rounded-3xl p-5 shadow-2xl flex flex-col justify-between overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-sky-400">
              <Cpu className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-black text-white tracking-wide uppercase font-mono">
                  ESP32-WROOM-32 · 30-Pin EDA Board
                </h2>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                    node.isRunning
                      ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  {node.isRunning ? 'Streaming' : 'Standby'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 font-mono">
                Node: <span className="text-sky-400 font-bold">{node.deviceId}</span> ({node.system}) · Click any active GPIO header to jump to its pin channel
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] font-mono">
            <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-300">
              3.3V Logic · 12-bit ADC (0–4095)
            </span>
          </div>
        </div>

        {/* 30-Pin Horizontal PCB Footprint */}
        <div className="overflow-x-auto pb-2">
          <div className="min-w-[680px] bg-slate-900/70 border border-slate-800 rounded-2xl p-4 relative">
            {/* Top 15-Pin Row */}
            <div className="grid grid-cols-[repeat(15,minmax(0,1fr))] gap-1.5 mb-3">
              {TOP_HEADER_PINS.map((hdr) => {
                const simPin = hdr.gpio !== undefined ? pinMap.get(hdr.gpio) : undefined;
                const isSelected = hdr.gpio !== undefined && selectedGpio === hdr.gpio;
                const isActive =
                  simPin &&
                  (simPin.mode === 'DIGITAL_OUTPUT' ? simPin.digitalHigh : simPin.enabled);

                return (
                  <button
                    key={hdr.key}
                    type="button"
                    disabled={!simPin}
                    onClick={() => hdr.gpio !== undefined && onSelectGpio?.(hdr.gpio)}
                    className={`flex flex-col items-center p-1.5 rounded-lg border text-center transition-all ${
                      simPin
                        ? isSelected
                          ? 'bg-sky-500/20 border-sky-400 cursor-pointer'
                          : isActive
                          ? 'bg-emerald-500/10 border-emerald-500/40 hover:border-sky-400 cursor-pointer'
                          : 'bg-slate-950/80 border-slate-800 hover:border-slate-600 cursor-pointer opacity-70'
                        : 'bg-slate-950/40 border-slate-800/60 cursor-default'
                    }`}
                    title={
                      simPin
                        ? `${simPin.label} (${simPin.role}): ${renderPinReadout(simPin)}`
                        : hdr.label
                    }
                  >
                    <span
                      className={`text-[9px] font-mono font-bold ${
                        hdr.kind === 'power'
                          ? 'text-rose-400'
                          : hdr.kind === 'gnd'
                          ? 'text-slate-400'
                          : hdr.kind === 'control'
                          ? 'text-amber-400'
                          : isActive
                          ? 'text-emerald-300'
                          : 'text-sky-400'
                      }`}
                    >
                      {hdr.label}
                    </span>
                    <span
                      className={`mt-1 w-3 h-3 rounded-sm border ${
                        hdr.kind === 'power'
                          ? 'bg-rose-500 border-rose-300'
                          : hdr.kind === 'gnd'
                          ? 'bg-slate-700 border-slate-500'
                          : hdr.kind === 'control'
                          ? 'bg-amber-600 border-amber-400'
                          : isActive
                          ? 'bg-emerald-400 border-emerald-200 shadow-sm shadow-emerald-400/50'
                          : simPin
                          ? 'bg-slate-800 border-slate-600'
                          : 'bg-sky-900/50 border-sky-700/60'
                      }`}
                    />
                    <span className="mt-1 text-[8px] font-mono text-slate-400 leading-none truncate w-full">
                      {simPin
                        ? simPin.mode === 'ADC_INPUT'
                          ? simPin.enabled
                            ? `${simPin.voltage.toFixed(1)}V`
                            : 'OFF'
                          : simPin.digitalHigh
                          ? 'HI'
                          : 'LO'
                        : '—'}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Central ESP32 PCB & RF Shield */}
            <div className="my-2 bg-[#070b14] border-2 border-slate-700/80 rounded-xl px-6 py-4 flex items-center justify-between relative">
              {/* Micro USB */}
              <div className="flex items-center gap-3">
                <div className="w-8 h-12 rounded-md bg-slate-700 border border-slate-500 flex items-center justify-center">
                  <div className="w-4 h-7 rounded-xs bg-slate-950" />
                </div>
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`w-2.5 h-2.5 rounded-full ${
                        node.isRunning
                          ? 'bg-emerald-400 shadow-sm shadow-emerald-400 animate-pulse'
                          : 'bg-rose-500'
                      }`}
                    />
                    <span className="text-[10px] font-mono font-bold text-slate-300">
                      PWR
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`w-2.5 h-2.5 rounded-full transition-all ${
                        ledOn
                          ? 'bg-amber-400 shadow-md shadow-amber-400'
                          : 'bg-slate-700'
                      }`}
                    />
                    <span className="text-[10px] font-mono font-bold text-slate-400">
                      GPIO2
                    </span>
                  </div>
                </div>
              </div>

              {/* Shield */}
              <div className="px-8 py-3 rounded-lg bg-slate-800/90 border border-slate-600 text-center shadow-inner">
                <div className="text-sm font-black font-mono text-white tracking-widest">
                  ESP-WROOM-32
                </div>
                <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                  Virtual MCU · {node.closedLoopPhysics ? 'Closed-Loop Physics ON' : 'Manual Pin Mode'}
                </div>
              </div>

              {/* PCB Wi-Fi Antenna Trace */}
              <div className="flex items-center gap-3">
                <div className="text-right font-mono">
                  <div className="text-[10px] text-emerald-400 font-bold flex items-center justify-end gap-1">
                    <Radio className="w-3 h-3" /> Wi-Fi STA
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {node.sensorIntervalMs === 0 ? 'Adaptive 30s/2s' : `${node.sensorIntervalMs}ms poll`}
                  </div>
                </div>
                <div className="w-10 h-12 rounded bg-slate-950 border border-slate-800 flex items-center justify-center">
                  <svg width="24" height="36" viewBox="0 0 24 36">
                    <path
                      d="M 12 4 Q 4 10 12 16 T 12 28"
                      stroke="#f59e0b"
                      strokeWidth="2"
                      fill="none"
                    />
                  </svg>
                </div>
              </div>
            </div>

            {/* Bottom 15-Pin Row */}
            <div className="grid grid-cols-[repeat(15,minmax(0,1fr))] gap-1.5 mt-3">
              {BOTTOM_HEADER_PINS.map((hdr) => {
                const simPin = hdr.gpio !== undefined ? pinMap.get(hdr.gpio) : undefined;
                const isSelected = hdr.gpio !== undefined && selectedGpio === hdr.gpio;
                const isActive =
                  simPin &&
                  (simPin.mode === 'DIGITAL_OUTPUT' ? simPin.digitalHigh : simPin.enabled);

                return (
                  <button
                    key={hdr.key}
                    type="button"
                    disabled={!simPin}
                    onClick={() => hdr.gpio !== undefined && onSelectGpio?.(hdr.gpio)}
                    className={`flex flex-col items-center p-1.5 rounded-lg border text-center transition-all ${
                      simPin
                        ? isSelected
                          ? 'bg-sky-500/20 border-sky-400 cursor-pointer'
                          : isActive
                          ? 'bg-emerald-500/10 border-emerald-500/40 hover:border-sky-400 cursor-pointer'
                          : 'bg-slate-950/80 border-slate-800 hover:border-slate-600 cursor-pointer opacity-70'
                        : 'bg-slate-950/40 border-slate-800/60 cursor-default'
                    }`}
                    title={
                      simPin
                        ? `${simPin.label} (${simPin.role}): ${renderPinReadout(simPin)}`
                        : hdr.label
                    }
                  >
                    <span className="text-[8px] font-mono text-slate-400 leading-none truncate w-full">
                      {simPin
                        ? simPin.mode === 'ADC_INPUT'
                          ? simPin.enabled
                            ? `${simPin.voltage.toFixed(1)}V`
                            : 'OFF'
                          : simPin.digitalHigh
                          ? 'HI'
                          : 'LO'
                        : '—'}
                    </span>
                    <span
                      className={`mt-1 w-3 h-3 rounded-sm border ${
                        hdr.kind === 'power'
                          ? 'bg-rose-500 border-rose-300'
                          : hdr.kind === 'gnd'
                          ? 'bg-slate-700 border-slate-500'
                          : isActive
                          ? hdr.gpio === 2 && ledOn
                            ? 'bg-amber-400 border-amber-200 shadow-sm shadow-amber-400'
                            : 'bg-emerald-400 border-emerald-200 shadow-sm shadow-emerald-400/50'
                          : simPin
                          ? 'bg-slate-800 border-slate-600'
                          : 'bg-sky-900/50 border-sky-700/60'
                      }`}
                    />
                    <span
                      className={`mt-1 text-[9px] font-mono font-bold ${
                        hdr.kind === 'power'
                          ? 'text-rose-400'
                          : hdr.kind === 'gnd'
                          ? 'text-slate-400'
                          : isActive
                          ? 'text-emerald-300'
                          : 'text-sky-400'
                      }`}
                    >
                      {hdr.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Live Pin Matrix Strip (All 9 Simulated GPIOs) */}
        <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
          {trackedGpios.map((gpio) => {
            const p = pinMap.get(gpio);
            if (!p) return null;
            const isActive =
              p.mode === 'DIGITAL_OUTPUT' ? p.digitalHigh : p.enabled;

            return (
              <button
                key={gpio}
                type="button"
                onClick={() => onSelectGpio?.(gpio)}
                className={`p-2 rounded-xl border text-left transition-all ${
                  selectedGpio === gpio
                    ? 'bg-sky-500/15 border-sky-400'
                    : isActive
                    ? 'bg-slate-900 border-slate-700 hover:border-emerald-500/50'
                    : 'bg-slate-900/40 border-slate-800/70 opacity-65 hover:opacity-100'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-mono font-bold text-sky-400">
                    GPIO {p.gpio}
                  </span>
                  <span
                    className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded ${
                      p.mode === 'DIGITAL_OUTPUT'
                        ? p.digitalHigh
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-slate-800 text-slate-400'
                        : p.enabled
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : 'bg-slate-800 text-slate-500'
                    }`}
                  >
                    {p.mode === 'DIGITAL_OUTPUT'
                      ? p.digitalHigh
                        ? 'HIGH'
                        : 'LOW'
                      : p.enabled
                      ? 'ON'
                      : 'OFF'}
                  </span>
                </div>
                <div className="text-[10px] text-slate-300 font-semibold truncate mt-0.5">
                  {p.role}
                </div>
                <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                  {renderPinReadout(p)}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right: Server-Actuated Output Panel & Packet Telemetry */}
      <div className="xl:col-span-4 flex flex-col gap-4">
        {/* GPIO 26 — Peristaltic Pump Relay */}
        <div
          className={`rounded-3xl p-5 border-2 transition-all bg-slate-950 ${
            pumpOn
              ? 'border-cyan-400/70 shadow-lg shadow-cyan-500/15'
              : 'border-slate-800'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div
                className={`p-3 rounded-2xl border ${
                  pumpOn
                    ? 'bg-cyan-500/20 border-cyan-400/40 text-cyan-300'
                    : 'bg-slate-900 border-slate-800 text-slate-500'
                }`}
              >
                <RefreshCw
                  className={`w-6 h-6 ${pumpOn ? 'animate-spin' : ''}`}
                />
              </div>
              <div>
                <div className="text-[10px] font-mono font-bold text-cyan-400 uppercase tracking-wider">
                  GPIO 26 · DIGITAL_OUTPUT
                </div>
                <h3 className="text-sm font-black text-white">
                  Peristaltic Pump Relay
                </h3>
              </div>
            </div>

            <span
              className={`px-2.5 py-1 rounded-full text-[11px] font-mono font-black uppercase border ${
                pumpOn
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40 shadow-sm shadow-emerald-500/20'
                  : 'bg-slate-900 text-slate-400 border-slate-800'
              }`}
            >
              {pumpOn ? 'ACTIVE · HIGH' : 'IDLE · LOW'}
            </span>
          </div>

          {node.pumpRemainingSeconds > 0 && (
            <div className="mt-3 px-3 py-2 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-between text-xs font-mono">
              <span className="text-cyan-300 flex items-center gap-1.5 font-semibold">
                <Clock className="w-3.5 h-3.5 animate-pulse" />
                Dosed Timer Active
              </span>
              <span className="text-white font-black">
                {node.pumpRemainingSeconds}s remaining
              </span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5 mt-4">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() =>
                sendRelayCommand(
                  'pump',
                  pumpOn ? 'off' : 'on',
                  'toggle_pump',
                  `Queued server pump ${pumpOn ? 'OFF' : 'ON'} command`
                )
              }
              className={`py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-all disabled:opacity-50 ${
                pumpOn
                  ? 'bg-rose-500/15 text-rose-300 border-rose-500/30 hover:bg-rose-500/25'
                  : 'bg-cyan-500 text-slate-950 border-cyan-400 hover:bg-cyan-400'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              {busyAction === 'toggle_pump'
                ? 'Sending...'
                : pumpOn
                ? 'Turn Pump OFF'
                : 'Toggle Pump ON'}
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() =>
                sendRelayCommand(
                  'pump_duration',
                  '10',
                  'pulse_10s',
                  'Queued 10s dosed pump pulse via server'
                )
              }
              className="py-2.5 px-3 rounded-xl text-xs font-bold bg-slate-900 text-cyan-300 border border-slate-700 hover:border-cyan-400/60 flex items-center justify-center gap-1.5 transition-all disabled:opacity-50"
            >
              <Droplet className="w-3.5 h-3.5" />
              {busyAction === 'pulse_10s' ? 'Sending...' : 'Pulse 10s'}
            </button>
          </div>
        </div>

        {/* GPIO 2 — Grow / Status LED */}
        <div
          className={`rounded-3xl p-5 border-2 transition-all bg-slate-950 ${
            ledOn
              ? 'border-amber-400/80 shadow-lg shadow-amber-500/20'
              : 'border-slate-800'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div
                className={`p-3 rounded-2xl border transition-all ${
                  ledOn
                    ? 'bg-amber-500/25 border-amber-400/50 text-amber-300 shadow-md shadow-amber-500/30'
                    : 'bg-slate-900 border-slate-800 text-slate-500'
                }`}
              >
                <Lightbulb className="w-6 h-6" />
              </div>
              <div>
                <div className="text-[10px] font-mono font-bold text-amber-400 uppercase tracking-wider">
                  GPIO 2 · DIGITAL_OUTPUT
                </div>
                <h3 className="text-sm font-black text-white">
                  Grow / Status LED
                </h3>
              </div>
            </div>

            <span
              className={`px-2.5 py-1 rounded-full text-[11px] font-mono font-black uppercase border ${
                ledOn
                  ? 'bg-amber-500/20 text-amber-300 border-amber-400/40'
                  : 'bg-slate-900 text-slate-400 border-slate-800'
              }`}
            >
              {ledOn ? 'ILLUMINATED' : 'OFF · LOW'}
            </span>
          </div>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() =>
              sendRelayCommand(
                'led',
                ledOn ? 'off' : 'on',
                'toggle_led',
                `Queued server LED ${ledOn ? 'OFF' : 'ON'} command`
              )
            }
            className={`w-full mt-4 py-2.5 px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-2 border transition-all disabled:opacity-50 ${
              ledOn
                ? 'bg-slate-900 text-amber-300 border-amber-500/40 hover:bg-slate-800'
                : 'bg-amber-500 text-slate-950 border-amber-400 hover:bg-amber-400'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            {busyAction === 'toggle_led'
              ? 'Sending...'
              : ledOn
              ? 'Turn LED OFF'
              : 'Toggle LED ON'}
          </button>
        </div>

        {/* Live Packet Telemetry Counters */}
        <div className="rounded-3xl p-5 bg-slate-950 border border-slate-800 flex-1 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-black text-white uppercase tracking-wider flex items-center gap-2">
              <Activity className="w-4 h-4 text-emerald-400" />
              Packet Telemetry
            </span>
            {node.lastTelemetryAt && (
              <span className="text-[10px] font-mono text-slate-400">
                Last TX:{' '}
                {new Date(node.lastTelemetryAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })}
              </span>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div className="p-3 rounded-2xl bg-slate-900 border border-slate-800">
              <div className="text-[10px] font-mono text-slate-400 uppercase flex items-center gap-1">
                TX Packets <ArrowUpRight className="w-3 h-3 text-emerald-400" />
              </div>
              <div className="text-xl font-black font-mono text-emerald-400 mt-1">
                {node.txCount}
              </div>
            </div>

            <div className="p-3 rounded-2xl bg-slate-900 border border-slate-800">
              <div className="text-[10px] font-mono text-slate-400 uppercase">
                RX Commands
              </div>
              <div className="text-xl font-black font-mono text-sky-400 mt-1">
                {node.rxCommandCount}
              </div>
            </div>

            <div className="p-3 rounded-2xl bg-slate-900 border border-slate-800">
              <div className="text-[10px] font-mono text-slate-400 uppercase">
                Uptime
              </div>
              <div className="text-sm font-black font-mono text-slate-200 mt-2">
                {formatUptime(node.uptimeSeconds)}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
