"use client";

import React, { useRef, useState, useEffect } from 'react';
import {
  Gauge,
  Activity,
  Thermometer,
  Droplet,
  Flame,
  Wind,
  Sprout,
  Power,
} from 'lucide-react';
import { SimulatedNodeState, SimulatorPinPatch } from '@/lib/types';

interface SensorPinDeckProps {
  node: SimulatedNodeState;
  selectedGpio?: number | null;
  onPatchPins: (patch: SimulatorPinPatch) => Promise<void> | void;
}

const ADC_VREF = 3.3;
const ADC_MAX = 4095;

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function roundTo(val: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

function tdsFromVoltage(voltage: number, waterTempC: number): number {
  if (voltage <= 0) return 0;
  const compCoeff = Math.max(0.1, 1.0 + 0.02 * (waterTempC - 25.0));
  const vComp = voltage / compCoeff;
  const tds =
    (133.42 * vComp * vComp * vComp -
      255.86 * vComp * vComp +
      857.39 * vComp) *
    0.5;
  return clamp(Math.round(tds), 0, 2000);
}

function voltageFromTds(tdsPpm: number, waterTempC: number): number {
  if (tdsPpm <= 0) return 0;
  let lo = 0.0;
  let hi = 3.5;
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) * 0.5;
    const computed =
      (133.42 * mid * mid * mid - 255.86 * mid * mid + 857.39 * mid) * 0.5;
    if (computed < tdsPpm) lo = mid;
    else hi = mid;
  }
  const vComp = (lo + hi) * 0.5;
  const compCoeff = Math.max(0.1, 1.0 + 0.02 * (waterTempC - 25.0));
  return roundTo(clamp(vComp * compCoeff, 0, ADC_VREF), 2);
}

function voltageToAdc(voltage: number): number {
  return clamp(Math.round((voltage / ADC_VREF) * ADC_MAX), 0, ADC_MAX);
}

function adcToVoltage(adc: number): number {
  return roundTo(clamp((adc / ADC_MAX) * ADC_VREF, 0, ADC_VREF), 2);
}

function ToggleButton({
  enabled,
  onToggle,
  label,
}: {
  enabled: boolean;
  onToggle: () => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`px-2.5 py-1 rounded-lg text-[10px] font-mono font-black uppercase tracking-wider border flex items-center gap-1 transition-all ${
        enabled
          ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40 hover:bg-emerald-500/25'
          : 'bg-slate-900 text-slate-500 border-slate-700 hover:text-slate-300'
      }`}
    >
      <Power className="w-3 h-3" />
      {label ? `${label}: ${enabled ? 'ON' : 'OFF'}` : enabled ? 'ENABLED' : 'DISABLED'}
    </button>
  );
}

export default function SensorPinDeck({
  node,
  selectedGpio,
  onPatchPins,
}: SensorPinDeckProps) {
  // Local draft overrides while dragging sliders for smooth 60fps UI
  const [draft, setDraft] = useState<Partial<SimulatedNodeState>>({});
  const throttleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingPatchRef = useRef<SimulatorPinPatch>({});
  const cardRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const onPatchPinsRef = useRef(onPatchPins);

  useEffect(() => {
    onPatchPinsRef.current = onPatchPins;
  }, [onPatchPins]);

  // Scroll highlighted GPIO card into view when clicked on EDA board
  useEffect(() => {
    if (selectedGpio && cardRefs.current[selectedGpio]) {
      cardRefs.current[selectedGpio]?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      });
    }
  }, [selectedGpio]);

  // Clear active slider draft if pointer/key is released outside the range input
  const hasDraft = Object.keys(draft).length > 0;
  useEffect(() => {
    if (!hasDraft) return;
    const handleGlobalRelease = () => {
      if (Object.keys(pendingPatchRef.current).length > 0) {
        const toSend: SimulatorPinPatch = {
          ...pendingPatchRef.current,
          pushImmediately: true,
        };
        pendingPatchRef.current = {};
        if (throttleTimerRef.current) {
          clearTimeout(throttleTimerRef.current);
          throttleTimerRef.current = null;
        }
        onPatchPinsRef.current(toSend);
      }
      setDraft({});
    };
    window.addEventListener('pointerup', handleGlobalRelease);
    window.addEventListener('keyup', handleGlobalRelease);
    return () => {
      window.removeEventListener('pointerup', handleGlobalRelease);
      window.removeEventListener('keyup', handleGlobalRelease);
    };
  }, [hasDraft]);

  // Cleanup throttle timer on unmount
  useEffect(() => {
    return () => {
      if (throttleTimerRef.current) clearTimeout(throttleTimerRef.current);
    };
  }, []);

  const flushPatch = (immediatePatch?: SimulatorPinPatch) => {
    const merged: SimulatorPinPatch = {
      ...pendingPatchRef.current,
      ...immediatePatch,
      pushImmediately: true,
    };
    pendingPatchRef.current = {};
    if (throttleTimerRef.current) {
      clearTimeout(throttleTimerRef.current);
      throttleTimerRef.current = null;
    }
    onPatchPins(merged);
  };

  const scheduleThrottledPatch = (
    localUpdate: Partial<SimulatedNodeState>,
    patch: SimulatorPinPatch
  ) => {
    setDraft((prev) => ({ ...prev, ...localUpdate }));
    pendingPatchRef.current = { ...pendingPatchRef.current, ...patch };

    if (!throttleTimerRef.current) {
      throttleTimerRef.current = setTimeout(() => {
        const toSend: SimulatorPinPatch = {
          ...pendingPatchRef.current,
          pushImmediately: true,
        };
        pendingPatchRef.current = {};
        throttleTimerRef.current = null;
        onPatchPins(toSend);
      }, 120);
    }
  };

  // Current effective values (draft overrides node until release)
  const ph = draft.ph ?? node.ph;
  const tds = draft.tds ?? node.tds;
  const temperature = draft.temperature ?? node.temperature;
  const waterLevel = draft.waterLevel ?? node.waterLevel;
  const dissolvedOxygen = draft.dissolvedOxygen ?? node.dissolvedOxygen;
  const ambientTemp = draft.ambientTemp ?? node.ambientTemp;
  const humidity = draft.humidity ?? node.humidity;
  const moisture = draft.moisture ?? node.moisture;

  // Derived pin voltages & ADCs matching ESP32Firmware.ino & HardwareSimulatorService.cs
  const tdsRefTemp = node.enableWaterTemp ? temperature : 25.0;
  const tdsVoltage = node.enableTds ? voltageFromTds(tds, tdsRefTemp) : 0;
  const phVoltage = node.enablePh
    ? roundTo(clamp(1.65 - (ph - 7.0) / 3.5, 0, ADC_VREF), 2)
    : 0;
  const levelVoltage = node.enableWaterLevel
    ? roundTo(clamp((waterLevel / 100) * ADC_VREF, 0, ADC_VREF), 2)
    : 0;
  const doVoltage = node.enableDo
    ? roundTo(clamp((dissolvedOxygen * 3.0) / 16.0, 0, ADC_VREF), 2)
    : 0;
  const moistureVoltage = node.enableMoisture
    ? roundTo(clamp((moisture / 100) * ADC_VREF, 0, ADC_VREF), 2)
    : 0;

  const commitRelease = (clearKeys: Array<keyof SimulatedNodeState>) => {
    if (Object.keys(pendingPatchRef.current).length > 0) {
      flushPatch();
    }
    setDraft((prev) => {
      const next = { ...prev };
      clearKeys.forEach((k) => delete next[k]);
      return next;
    });
  };

  const handleToggleChannel = (patch: SimulatorPinPatch) => {
    onPatchPins({ ...patch, pushImmediately: true });
  };

  const cardClass = (gpio: number, enabled: boolean) =>
    `rounded-3xl p-5 border transition-all bg-slate-950 ${
      selectedGpio === gpio
        ? 'border-sky-400 ring-2 ring-sky-500/30 shadow-xl shadow-sky-500/10'
        : enabled
        ? 'border-slate-800 hover:border-slate-700'
        : 'border-slate-900 opacity-70'
    }`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-black text-text tracking-tight">
            Per-Pin Sensor Control Deck (8 Channels)
          </h2>
          <p className="text-xs text-text-muted">
            Toggle hardware `#define ENABLE_*_SENSOR` flags and drag engineering or raw ADC/voltage sliders to stream live values to the backend.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {/* 1. GPIO 32 — TDS / EC Probe */}
        <div
          ref={(el) => {
            cardRefs.current[32] = el;
          }}
          className={cardClass(32, node.enableTds)}
        >
          <div className="flex items-start justify-between gap-2 mb-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 text-emerald-400">
                <Gauge className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[10px] font-mono font-bold text-sky-400">
                  GPIO 32 (ADC1_CH4)
                </div>
                <h3 className="text-sm font-black text-white">TDS / EC Probe</h3>
              </div>
            </div>
            <ToggleButton
              enabled={node.enableTds}
              onToggle={() => handleToggleChannel({ enableTds: !node.enableTds })}
            />
          </div>

          <div className="flex items-baseline justify-between mb-2">
            <span className="text-2xl font-black font-mono text-white">
              {node.enableTds ? Math.round(tds) : '0'}{' '}
              <span className="text-xs text-slate-400 font-normal">ppm</span>
            </span>
            <span className="text-[11px] font-mono text-emerald-400">
              {tdsVoltage.toFixed(2)}V · ADC {voltageToAdc(tdsVoltage)}
            </span>
          </div>

          <div className="space-y-3 mt-3">
            <div>
              <div className="flex justify-between text-[10px] font-mono text-slate-400 mb-1">
                <span>Nutrient TDS (0–2000 ppm)</span>
                <span>Target: 800–1200</span>
              </div>
              <input
                type="range"
                min={0}
                max={2000}
                step={5}
                disabled={!node.enableTds}
                value={tds}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  scheduleThrottledPatch({ tds: val }, { tds: val });
                }}
                onMouseUp={() => commitRelease(['tds'])}
                onTouchEnd={() => commitRelease(['tds'])}
                className="w-full accent-emerald-400 cursor-pointer disabled:opacity-40"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-900">
              <div>
                <div className="flex justify-between text-[10px] font-mono text-slate-400 mb-1">
                  <span>Gravity V</span>
                  <span>{tdsVoltage.toFixed(2)}V</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={2.3}
                  step={0.01}
                  disabled={!node.enableTds}
                  value={Math.min(2.3, tdsVoltage)}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    const nextTds = tdsFromVoltage(v, tdsRefTemp);
                    scheduleThrottledPatch({ tds: nextTds }, { tds: nextTds });
                  }}
                  onMouseUp={() => commitRelease(['tds'])}
                  onTouchEnd={() => commitRelease(['tds'])}
                  className="w-full accent-sky-400 cursor-pointer disabled:opacity-40"
                />
              </div>
              <div>
                <div className="flex justify-between text-[10px] font-mono text-slate-400 mb-1">
                  <span>12-bit ADC</span>
                  <span>{voltageToAdc(tdsVoltage)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={4095}
                  step={10}
                  disabled={!node.enableTds}
                  value={voltageToAdc(tdsVoltage)}
                  onChange={(e) => {
                    const v = adcToVoltage(Number(e.target.value));
                    const nextTds = tdsFromVoltage(v, tdsRefTemp);
                    scheduleThrottledPatch({ tds: nextTds }, { tds: nextTds });
                  }}
                  onMouseUp={() => commitRelease(['tds'])}
                  onTouchEnd={() => commitRelease(['tds'])}
                  className="w-full accent-cyan-400 cursor-pointer disabled:opacity-40"
                />
              </div>
            </div>
          </div>
        </div>

        {/* 2. GPIO 36 — Analog pH Probe */}
        <div
          ref={(el) => {
            cardRefs.current[36] = el;
          }}
          className={cardClass(36, node.enablePh)}
        >
          <div className="flex items-start justify-between gap-2 mb-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 text-sky-400">
                <Activity className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[10px] font-mono font-bold text-sky-400">
                  GPIO 36 (ADC1_CH0)
                </div>
                <h3 className="text-sm font-black text-white">Analog pH Probe</h3>
              </div>
            </div>
            <ToggleButton
              enabled={node.enablePh}
              onToggle={() => handleToggleChannel({ enablePh: !node.enablePh })}
            />
          </div>

          <div className="flex items-baseline justify-between mb-2">
            <span className="text-2xl font-black font-mono text-white">
              {node.enablePh ? ph.toFixed(2) : '0.00'}{' '}
              <span className="text-xs text-slate-400 font-normal">pH</span>
            </span>
            <span className="text-[11px] font-mono text-sky-400">
              {phVoltage.toFixed(2)}V · ADC {voltageToAdc(phVoltage)}
            </span>
          </div>

          <div className="space-y-3 mt-3">
            <div>
              <div className="flex justify-between text-[10px] font-mono text-slate-400 mb-1">
                <span>Acidity / Alkalinity (0.0–14.0)</span>
                <span>Target: 5.5–6.5</span>
              </div>
              <input
                type="range"
                min={0}
                max={14}
                step={0.05}
                disabled={!node.enablePh}
                value={ph}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  scheduleThrottledPatch({ ph: val }, { ph: val });
                }}
                onMouseUp={() => commitRelease(['ph'])}
                onTouchEnd={() => commitRelease(['ph'])}
                className="w-full accent-sky-400 cursor-pointer disabled:opacity-40"
              />
            </div>

            <div className="pt-2 border-t border-slate-900">
              <div className="flex justify-between text-[10px] font-mono text-slate-400 mb-1">
                <span>Pin Voltage / ADC (0.00–3.30V)</span>
                <span>
                  {phVoltage.toFixed(2)}V / {voltageToAdc(phVoltage)}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={3.3}
                step={0.01}
                disabled={!node.enablePh}
                value={phVoltage}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  const nextPh = roundTo(clamp(7.0 + (1.65 - v) * 3.5, 0, 14), 2);
                  scheduleThrottledPatch({ ph: nextPh }, { ph: nextPh });
                }}
                onMouseUp={() => commitRelease(['ph'])}
                onTouchEnd={() => commitRelease(['ph'])}
                className="w-full accent-cyan-400 cursor-pointer disabled:opacity-40"
              />
            </div>
          </div>
        </div>

        {/* 3. GPIO 4 — DS18B20 Water Temp */}
        <div
          ref={(el) => {
            cardRefs.current[4] = el;
          }}
          className={cardClass(4, node.enableWaterTemp)}
        >
          <div className="flex items-start justify-between gap-2 mb-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 text-amber-400">
                <Thermometer className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[10px] font-mono font-bold text-sky-400">
                  GPIO 4 (OneWire)
                </div>
                <h3 className="text-sm font-black text-white">
                  DS18B20 Water Temp
                </h3>
              </div>
            </div>
            <ToggleButton
              enabled={node.enableWaterTemp}
              onToggle={() =>
                handleToggleChannel({ enableWaterTemp: !node.enableWaterTemp })
              }
            />
          </div>

          <div className="flex items-baseline justify-between mb-2">
            <span className="text-2xl font-black font-mono text-white">
              {node.enableWaterTemp ? temperature.toFixed(1) : '0.0'}{' '}
              <span className="text-xs text-slate-400 font-normal">°C</span>
            </span>
            <span className="text-[11px] font-mono text-amber-400">
              {node.enableWaterTemp ? 'OneWire Bus Active' : 'Bus Idle (25°C ref)'}
            </span>
          </div>

          <div className="space-y-3 mt-3">
            <div>
              <div className="flex justify-between text-[10px] font-mono text-slate-400 mb-1">
                <span>Reservoir Temp (5.0–40.0 °C)</span>
                <span>Target: 18–23 °C</span>
              </div>
              <input
                type="range"
                min={5}
                max={40}
                step={0.1}
                disabled={!node.enableWaterTemp}
                value={temperature}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  scheduleThrottledPatch(
                    { temperature: val },
                    { temperature: val }
                  );
                }}
                onMouseUp={() => commitRelease(['temperature'])}
                onTouchEnd={() => commitRelease(['temperature'])}
                className="w-full accent-amber-400 cursor-pointer disabled:opacity-40"
              />
            </div>

            <div className="pt-2 border-t border-slate-900 text-[10px] font-mono text-slate-400">
              TDS temp compensation uses{' '}
              <span className="text-slate-200 font-bold">
                {node.enableWaterTemp ? `${temperature.toFixed(1)} °C` : '25.0 °C default'}
              </span>
            </div>
          </div>
        </div>

        {/* 4. GPIO 34 — Reservoir Water Level */}
        <div
          ref={(el) => {
            cardRefs.current[34] = el;
          }}
          className={cardClass(34, node.enableWaterLevel)}
        >
          <div className="flex items-start justify-between gap-2 mb-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 text-cyan-400">
                <Droplet className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[10px] font-mono font-bold text-sky-400">
                  GPIO 34 (ADC1_CH6)
                </div>
                <h3 className="text-sm font-black text-white">
                  Reservoir Water Level
                </h3>
              </div>
            </div>
            <ToggleButton
              enabled={node.enableWaterLevel}
              onToggle={() =>
                handleToggleChannel({ enableWaterLevel: !node.enableWaterLevel })
              }
            />
          </div>

          <div className="flex items-baseline justify-between mb-2">
            <span className="text-2xl font-black font-mono text-white">
              {node.enableWaterLevel ? Math.round(waterLevel) : '0'}{' '}
              <span className="text-xs text-slate-400 font-normal">%</span>
            </span>
            <span className="text-[11px] font-mono text-cyan-400">
              {levelVoltage.toFixed(2)}V · ADC {voltageToAdc(levelVoltage)}
            </span>
          </div>

          <div className="space-y-3 mt-3">
            <div>
              <div className="flex justify-between text-[10px] font-mono text-slate-400 mb-1">
                <span>Fill Depth (0–100 %)</span>
                <span>Min Safe: 70%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                disabled={!node.enableWaterLevel}
                value={waterLevel}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  scheduleThrottledPatch(
                    { waterLevel: val },
                    { waterLevel: val }
                  );
                }}
                onMouseUp={() => commitRelease(['waterLevel'])}
                onTouchEnd={() => commitRelease(['waterLevel'])}
                className="w-full accent-cyan-400 cursor-pointer disabled:opacity-40"
              />
            </div>

            <div className="pt-2 border-t border-slate-900">
              <div className="flex justify-between text-[10px] font-mono text-slate-400 mb-1">
                <span>Pin Voltage / ADC (0.00–3.30V)</span>
                <span>
                  {levelVoltage.toFixed(2)}V / {voltageToAdc(levelVoltage)}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={3.3}
                step={0.01}
                disabled={!node.enableWaterLevel}
                value={levelVoltage}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  const nextLvl = Math.round(clamp((v / ADC_VREF) * 100, 0, 100));
                  scheduleThrottledPatch(
                    { waterLevel: nextLvl },
                    { waterLevel: nextLvl }
                  );
                }}
                onMouseUp={() => commitRelease(['waterLevel'])}
                onTouchEnd={() => commitRelease(['waterLevel'])}
                className="w-full accent-sky-400 cursor-pointer disabled:opacity-40"
              />
            </div>
          </div>
        </div>

        {/* 5. GPIO 35 — Dissolved Oxygen */}
        <div
          ref={(el) => {
            cardRefs.current[35] = el;
          }}
          className={cardClass(35, node.enableDo)}
        >
          <div className="flex items-start justify-between gap-2 mb-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 text-teal-400">
                <Flame className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[10px] font-mono font-bold text-sky-400">
                  GPIO 35 (ADC1_CH7)
                </div>
                <h3 className="text-sm font-black text-white">
                  Dissolved Oxygen
                </h3>
              </div>
            </div>
            <ToggleButton
              enabled={node.enableDo}
              onToggle={() => handleToggleChannel({ enableDo: !node.enableDo })}
            />
          </div>

          <div className="flex items-baseline justify-between mb-2">
            <span className="text-2xl font-black font-mono text-white">
              {node.enableDo ? dissolvedOxygen.toFixed(1) : '0.0'}{' '}
              <span className="text-xs text-slate-400 font-normal">mg/L</span>
            </span>
            <span className="text-[11px] font-mono text-teal-400">
              {doVoltage.toFixed(2)}V · ADC {voltageToAdc(doVoltage)}
            </span>
          </div>

          <div className="space-y-3 mt-3">
            <div>
              <div className="flex justify-between text-[10px] font-mono text-slate-400 mb-1">
                <span>Concentration (0.0–16.0 mg/L)</span>
                <span>Target: ≥ 6.0 mg/L</span>
              </div>
              <input
                type="range"
                min={0}
                max={16}
                step={0.1}
                disabled={!node.enableDo}
                value={dissolvedOxygen}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  scheduleThrottledPatch(
                    { dissolvedOxygen: val },
                    { dissolvedOxygen: val }
                  );
                }}
                onMouseUp={() => commitRelease(['dissolvedOxygen'])}
                onTouchEnd={() => commitRelease(['dissolvedOxygen'])}
                className="w-full accent-teal-400 cursor-pointer disabled:opacity-40"
              />
            </div>

            <div className="pt-2 border-t border-slate-900">
              <div className="flex justify-between text-[10px] font-mono text-slate-400 mb-1">
                <span>Pin Voltage / ADC (0.00–3.30V)</span>
                <span>
                  {doVoltage.toFixed(2)}V / {voltageToAdc(doVoltage)}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={3.3}
                step={0.01}
                disabled={!node.enableDo}
                value={doVoltage}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  const nextDo = roundTo(clamp((16.0 / 3.0) * v, 0, 16), 1);
                  scheduleThrottledPatch(
                    { dissolvedOxygen: nextDo },
                    { dissolvedOxygen: nextDo }
                  );
                }}
                onMouseUp={() => commitRelease(['dissolvedOxygen'])}
                onTouchEnd={() => commitRelease(['dissolvedOxygen'])}
                className="w-full accent-sky-400 cursor-pointer disabled:opacity-40"
              />
            </div>
          </div>
        </div>

        {/* 6. GPIO 15 — DHT22 Ambient Temp & Air Humidity */}
        <div
          ref={(el) => {
            cardRefs.current[15] = el;
          }}
          className={cardClass(15, node.enableAmbientTemp || node.enableHumidity)}
        >
          <div className="flex items-start justify-between gap-2 mb-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 text-indigo-400">
                <Wind className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[10px] font-mono font-bold text-sky-400">
                  GPIO 15 (DHT22)
                </div>
                <h3 className="text-sm font-black text-white">
                  Ambient Temp & Humidity
                </h3>
              </div>
            </div>
            <ToggleButton
              enabled={node.enableAmbientTemp || node.enableHumidity}
              onToggle={() => {
                const next = !(node.enableAmbientTemp || node.enableHumidity);
                handleToggleChannel({
                  enableAmbientTemp: next,
                  enableHumidity: next,
                });
              }}
            />
          </div>

          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-lg font-black font-mono text-white">
              {node.enableAmbientTemp ? ambientTemp.toFixed(1) : '0.0'}°C{' '}
              <span className="text-slate-600">/</span>{' '}
              {node.enableHumidity ? Math.round(humidity) : '0'}% RH
            </span>
            <div className="flex items-center gap-1">
              <ToggleButton
                enabled={node.enableAmbientTemp}
                onToggle={() =>
                  handleToggleChannel({
                    enableAmbientTemp: !node.enableAmbientTemp,
                  })
                }
                label="T"
              />
              <ToggleButton
                enabled={node.enableHumidity}
                onToggle={() =>
                  handleToggleChannel({ enableHumidity: !node.enableHumidity })
                }
                label="RH"
              />
            </div>
          </div>

          <div className="space-y-3 mt-3">
            <div>
              <div className="flex justify-between text-[10px] font-mono text-slate-400 mb-1">
                <span>Ambient Air Temp (10–45 °C)</span>
                <span>{ambientTemp.toFixed(1)} °C</span>
              </div>
              <input
                type="range"
                min={10}
                max={45}
                step={0.5}
                disabled={!node.enableAmbientTemp}
                value={ambientTemp}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  scheduleThrottledPatch(
                    { ambientTemp: val },
                    { ambientTemp: val }
                  );
                }}
                onMouseUp={() => commitRelease(['ambientTemp'])}
                onTouchEnd={() => commitRelease(['ambientTemp'])}
                className="w-full accent-indigo-400 cursor-pointer disabled:opacity-40"
              />
            </div>

            <div>
              <div className="flex justify-between text-[10px] font-mono text-slate-400 mb-1">
                <span>Air Humidity (10–95 %)</span>
                <span>{Math.round(humidity)} %</span>
              </div>
              <input
                type="range"
                min={10}
                max={95}
                step={1}
                disabled={!node.enableHumidity}
                value={humidity}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  scheduleThrottledPatch({ humidity: val }, { humidity: val });
                }}
                onMouseUp={() => commitRelease(['humidity'])}
                onTouchEnd={() => commitRelease(['humidity'])}
                className="w-full accent-sky-400 cursor-pointer disabled:opacity-40"
              />
            </div>
          </div>
        </div>

        {/* 7. GPIO 33 — Root Zone Moisture */}
        <div
          ref={(el) => {
            cardRefs.current[33] = el;
          }}
          className={cardClass(33, node.enableMoisture)}
        >
          <div className="flex items-start justify-between gap-2 mb-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 text-lime-400">
                <Sprout className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[10px] font-mono font-bold text-sky-400">
                  GPIO 33 (ADC1_CH5)
                </div>
                <h3 className="text-sm font-black text-white">
                  Root Zone Moisture
                </h3>
              </div>
            </div>
            <ToggleButton
              enabled={node.enableMoisture}
              onToggle={() =>
                handleToggleChannel({ enableMoisture: !node.enableMoisture })
              }
            />
          </div>

          <div className="flex items-baseline justify-between mb-2">
            <span className="text-2xl font-black font-mono text-white">
              {node.enableMoisture ? Math.round(moisture) : '0'}{' '}
              <span className="text-xs text-slate-400 font-normal">%</span>
            </span>
            <span className="text-[11px] font-mono text-lime-400">
              {moistureVoltage.toFixed(2)}V · ADC {voltageToAdc(moistureVoltage)}
            </span>
          </div>

          <div className="space-y-3 mt-3">
            <div>
              <div className="flex justify-between text-[10px] font-mono text-slate-400 mb-1">
                <span>Substrate Moisture (0–100 %)</span>
                <span>Target: 60–80%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                disabled={!node.enableMoisture}
                value={moisture}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  scheduleThrottledPatch({ moisture: val }, { moisture: val });
                }}
                onMouseUp={() => commitRelease(['moisture'])}
                onTouchEnd={() => commitRelease(['moisture'])}
                className="w-full accent-lime-400 cursor-pointer disabled:opacity-40"
              />
            </div>

            <div className="pt-2 border-t border-slate-900">
              <div className="flex justify-between text-[10px] font-mono text-slate-400 mb-1">
                <span>Pin Voltage / ADC (0.00–3.30V)</span>
                <span>
                  {moistureVoltage.toFixed(2)}V / {voltageToAdc(moistureVoltage)}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={3.3}
                step={0.01}
                disabled={!node.enableMoisture}
                value={moistureVoltage}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  const nextMoist = Math.round(
                    clamp((v / ADC_VREF) * 100, 0, 100)
                  );
                  scheduleThrottledPatch(
                    { moisture: nextMoist },
                    { moisture: nextMoist }
                  );
                }}
                onMouseUp={() => commitRelease(['moisture'])}
                onTouchEnd={() => commitRelease(['moisture'])}
                className="w-full accent-sky-400 cursor-pointer disabled:opacity-40"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
