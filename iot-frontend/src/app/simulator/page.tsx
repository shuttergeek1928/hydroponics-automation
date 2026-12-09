"use client";

import React, { useMemo, useState } from 'react';
import {
  Cpu,
  ExternalLink,
  Play,
  Square,
  Send,
  Plus,
  Sparkles,
  Wifi,
  WifiOff,
  AlertTriangle,
  FlaskConical,
  Droplet,
  Gauge,
  CheckCircle2,
  X,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import PageTransition from '@/components/PageTransition';
import { api } from '@/lib/api';
import { useRealtime } from '@/lib/realtime';
import { useToast } from '@/components/ui/Toast';
import { SimulatedNodeState, SimulatorPinPatch, SimulatorSerialLog } from '@/lib/types';
import Esp32PinoutBoard from '@/components/simulator/Esp32PinoutBoard';
import SensorPinDeck from '@/components/simulator/SensorPinDeck';
import SerialConsole from '@/components/simulator/SerialConsole';

const INTERVAL_OPTIONS: Array<{ label: string; ms: number }> = [
  { label: 'Adaptive', ms: 0 },
  { label: '1s', ms: 1000 },
  { label: '2s', ms: 2000 },
  { label: '5s', ms: 5000 },
  { label: '10s', ms: 10000 },
  { label: '30s', ms: 30000 },
];

const SCENARIO_PRESETS: Array<{
  id: 'optimal' | 'tds_only' | 'nutrient_burn' | 'ph_crash' | 'low_water';
  label: string;
  desc: string;
  icon: React.ElementType;
  tone: string;
}> = [
  {
    id: 'optimal',
    label: 'Optimal Hydroponics',
    desc: 'All 8 sensors healthy',
    icon: CheckCircle2,
    tone: 'emerald',
  },
  {
    id: 'tds_only',
    label: 'TDS-Only Bench Test',
    desc: 'ONLY GPIO 32 TDS enabled',
    icon: Gauge,
    tone: 'sky',
  },
  {
    id: 'nutrient_burn',
    label: 'Nutrient Burn (High TDS)',
    desc: 'TDS spike > 1650 ppm',
    icon: Sparkles,
    tone: 'amber',
  },
  {
    id: 'ph_crash',
    label: 'pH Acid Crash',
    desc: 'pH drop < 4.4 critical',
    icon: FlaskConical,
    tone: 'rose',
  },
  {
    id: 'low_water',
    label: 'Low Reservoir Critical',
    desc: 'Water level < 15%',
    icon: Droplet,
    tone: 'rose',
  },
];

const DEFAULT_FALLBACK_NODE: SimulatedNodeState = {
  deviceId: 'ESP32_SIM_001',
  name: 'Virtual ESP32 Bench #1',
  system: 'NFT',
  isRunning: false,
  closedLoopPhysics: true,
  sensorIntervalMs: 0,
  ph: 6.0,
  tds: 980,
  temperature: 20.5,
  waterLevel: 84,
  dissolvedOxygen: 7.4,
  ambientTemp: 23.5,
  humidity: 62,
  moisture: 68,
  enablePh: true,
  enableTds: true,
  enableWaterTemp: true,
  enableWaterLevel: true,
  enableDo: true,
  enableAmbientTemp: true,
  enableHumidity: true,
  enableMoisture: true,
  ledState: 'off',
  pumpState: 'off',
  pumpRemainingSeconds: 0,
  uptimeSeconds: 0,
  txCount: 0,
  rxCommandCount: 0,
  lastTelemetryAt: null,
  pins: [],
};

export default function SimulatorPage() {
  const {
    simulatorNodes,
    serialLogs,
    connectionStatus,
    useMock,
    setUseMockMode,
    refreshAll,
    pushSimulatorPins,
    triggerSimulatorSample,
    clearSerialLogs,
  } = useRealtime();
  const { showToast } = useToast();

  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('ESP32_SIM_001');
  const [selectedGpio, setSelectedGpio] = useState<number | null>(32);
  const [showSpawnModal, setShowSpawnModal] = useState(false);
  const [newNodeId, setNewNodeId] = useState('ESP32_SIM_002');
  const [newNodeName, setNewNodeName] = useState('Virtual DWC Node #2');
  const [newNodeSystem, setNewNodeSystem] = useState('DWC');
  const [busyControl, setBusyControl] = useState<string | null>(null);

  // Client-side preview fallback when in Mock Mode or backend has not seeded nodes yet
  const [mockPreviewNode, setMockPreviewNode] = useState<SimulatedNodeState>(
    DEFAULT_FALLBACK_NODE
  );
  const [mockLogs, setMockLogs] = useState<SimulatorSerialLog[]>([]);

  const nodesList = useMemo(
    () => (simulatorNodes.length > 0 ? simulatorNodes : [mockPreviewNode]),
    [simulatorNodes, mockPreviewNode]
  );

  const activeNode = useMemo(() => {
    const exact = nodesList.find((n) => n.deviceId === selectedDeviceId);
    if (exact) return exact;
    const defaultSim = nodesList.find((n) => n.deviceId === 'ESP32_SIM_001');
    return defaultSim || nodesList[0];
  }, [nodesList, selectedDeviceId]);

  const effectiveLogs =
    simulatorNodes.length > 0 ? serialLogs : mockLogs;

  const isBackendSynced = !useMock && simulatorNodes.length > 0;

  const appendLocalLog = (
    level: SimulatorSerialLog['level'],
    line: string
  ) => {
    setMockLogs((prev) => [
      ...prev.slice(-199),
      {
        id: Date.now() + Math.floor(Math.random() * 1000),
        deviceId: activeNode.deviceId,
        timestamp: new Date().toISOString(),
        level,
        line,
      },
    ]);
  };

  const handleSwitchToLiveMode = async () => {
    await setUseMockMode(false);
    showToast('Switched to Live Backend Mode — syncing virtual nodes...', 'info');
  };

  const handlePushPins = async (deviceId: string, patch: SimulatorPinPatch) => {
    if (useMock || simulatorNodes.length === 0) {
      setMockPreviewNode((prev) => ({ ...prev, ...patch }));
      if (useMock) {
        appendLocalLog(
          'WARN',
          'Mock Mode active: switch to Live Backend Mode to stream pins to DB & Main UI.'
        );
      }
      return;
    }

    try {
      await pushSimulatorPins(deviceId, patch);
    } catch {
      showToast('Failed to update virtual GPIO pins', 'error');
    }
  };

  const handleToggleStream = async () => {
    if (useMock) {
      showToast(
        'Enable Live Backend Mode to run server-side auto-streaming',
        'warning'
      );
      return;
    }

    setBusyControl('stream');
    try {
      if (activeNode.isRunning) {
        await api.stopSimulatorNode(activeNode.deviceId);
        showToast(`Stopped auto-stream on ${activeNode.deviceId}`, 'info');
      } else {
        await api.startSimulatorNode(activeNode.deviceId);
        showToast(`Started auto-stream on ${activeNode.deviceId}`, 'success');
      }
      await refreshAll();
    } catch {
      showToast('Failed to toggle simulator stream', 'error');
    } finally {
      setBusyControl(null);
    }
  };

  const handleTriggerSample = async () => {
    if (useMock) {
      setMockPreviewNode((prev) => ({
        ...prev,
        txCount: prev.txCount + 1,
        lastTelemetryAt: new Date().toISOString(),
      }));
      appendLocalLog(
        'INFO',
        `[PREVIEW] pH=${activeNode.enablePh ? activeNode.ph.toFixed(2) : '0.00'} | TDS=${
          activeNode.enableTds ? Math.round(activeNode.tds) : 0
        }ppm (Switch to Live Mode to persist)`
      );
      showToast('Live Backend Mode is required for server telemetry persistence', 'warning');
      return;
    }

    setBusyControl('sample');
    try {
      await triggerSimulatorSample(activeNode.deviceId);
      showToast(`Sent telemetry packet from ${activeNode.deviceId}`, 'success');
    } catch {
      showToast('Failed to emit sample packet', 'error');
    } finally {
      setBusyControl(null);
    }
  };

  const handleApplyPreset = async (
    preset: 'optimal' | 'tds_only' | 'nutrient_burn' | 'ph_crash' | 'low_water',
    label: string
  ) => {
    if (useMock || simulatorNodes.length === 0) {
      const presetMap: Record<typeof preset, SimulatorPinPatch> = {
        optimal: {
          enablePh: true,
          enableTds: true,
          enableWaterTemp: true,
          enableWaterLevel: true,
          enableDo: true,
          enableAmbientTemp: true,
          enableHumidity: true,
          enableMoisture: true,
          ph: 6.0,
          tds: 980,
          temperature: 20.5,
          waterLevel: 85,
          dissolvedOxygen: 7.5,
          ambientTemp: 23.5,
          humidity: 60,
          moisture: 68,
        },
        tds_only: {
          enablePh: false,
          enableTds: true,
          enableWaterTemp: false,
          enableWaterLevel: false,
          enableDo: false,
          enableAmbientTemp: false,
          enableHumidity: false,
          enableMoisture: false,
          tds: 950,
        },
        nutrient_burn: {
          enableTds: true,
          tds: 1780,
          ph: 5.7,
        },
        ph_crash: {
          enablePh: true,
          ph: 4.1,
        },
        low_water: {
          enableWaterLevel: true,
          waterLevel: 12,
        },
      };
      setMockPreviewNode((prev) => ({ ...prev, ...presetMap[preset] }));
      appendLocalLog('INFO', `[PREVIEW] Applied preset "${label}"`);
      if (useMock) {
        showToast(`Applied "${label}" locally (switch to Live Mode for server sync)`, 'info');
      }
      return;
    }

    setBusyControl(`preset_${preset}`);
    try {
      await api.applySimulatorPreset(activeNode.deviceId, preset);
      await refreshAll();
      showToast(`Applied "${label}" to ${activeNode.deviceId}`, 'success');
    } catch {
      showToast(`Failed to apply preset "${label}"`, 'error');
    } finally {
      setBusyControl(null);
    }
  };

  const handleSpawnNode = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = newNodeId.trim();
    const name = newNodeName.trim();
    if (!id || !name) {
      showToast('Device ID and Name are required', 'warning');
      return;
    }
    if (useMock) {
      showToast('Switch to Live Backend Mode to spawn server simulator nodes', 'warning');
      return;
    }

    setBusyControl('spawn');
    try {
      await api.createSimulatorNode({
        deviceId: id,
        name,
        system: newNodeSystem,
      });
      await refreshAll();
      setSelectedDeviceId(id);
      setShowSpawnModal(false);
      showToast(`Spawned virtual ESP32 node "${id}"`, 'success');
    } catch {
      showToast('Failed to spawn virtual ESP32 node', 'error');
    } finally {
      setBusyControl(null);
    }
  };

  const handleClearLogs = async (deviceId: string) => {
    if (simulatorNodes.length === 0) {
      setMockLogs([]);
      return;
    }
    try {
      await clearSerialLogs(deviceId);
      showToast(`Cleared UART logs for ${deviceId}`, 'info');
    } catch {
      showToast('Failed to clear serial logs', 'error');
    }
  };

  const handleDeleteNode = async (deviceId: string) => {
    if (useMock || deviceId === 'ESP32_SIM_001') return;
    setBusyControl('delete');
    try {
      await api.deleteSimulatorNode(deviceId);
      setSelectedDeviceId('ESP32_SIM_001');
      await refreshAll();
      showToast(`Deleted simulated node "${deviceId}"`, 'info');
    } catch {
      showToast(`Failed to delete simulated node "${deviceId}"`, 'error');
    } finally {
      setBusyControl(null);
    }
  };

  const connectionBadge = (() => {
    if (useMock) {
      return {
        label: 'Mock Mode',
        cls: 'bg-amber-50 text-amber-700 border-amber-200',
        icon: AlertTriangle,
      };
    }
    if (connectionStatus === 'connected') {
      return {
        label: 'SignalR Connected',
        cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        icon: Wifi,
      };
    }
    if (connectionStatus === 'reconnecting') {
      return {
        label: 'Reconnecting...',
        cls: 'bg-amber-50 text-amber-700 border-amber-200',
        icon: RefreshCw,
      };
    }
    return {
      label: 'Disconnected',
      cls: 'bg-rose-50 text-rose-700 border-rose-200',
      icon: WifiOff,
    };
  })();

  const ConnIcon = connectionBadge.icon;

  return (
    <PageTransition>
      <div className="space-y-6 pb-10">
        {/* Header Bar */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-3xl font-bold tracking-tight text-text flex items-center gap-3">
                <Cpu className="w-8 h-8 text-primary" />
                ESP32 Hardware &amp; Pin Simulator
              </h1>
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${connectionBadge.cls}`}
              >
                <ConnIcon
                  className={`w-3.5 h-3.5 ${
                    connectionStatus === 'reconnecting' ? 'animate-spin' : ''
                  }`}
                />
                {connectionBadge.label}
              </span>
            </div>
            <p className="text-text-muted text-sm mt-1">
              Simulate virtual ESP32 GPIO pins, ADC voltages, and sensor channels synchronized in real time with the backend server &amp; Main UI.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => window.open('/', '_blank')}
              className="btn-secondary text-xs h-10 px-4 flex items-center gap-2"
            >
              Open Main UI Side-by-Side
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setShowSpawnModal((s) => !s)}
              className="btn-primary text-xs h-10 px-4 flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              Spawn Virtual ESP32
            </button>
          </div>
        </div>

        {/* Mock Mode Warning Banner */}
        {useMock && (
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-amber-900">
                  Live Backend Mode is required for server-side ESP32 simulation &amp; SignalR sync
                </h3>
                <p className="text-xs text-amber-800 mt-0.5">
                  You are currently in Mock Mode. Switch to Live Mode so slider adjustments write to SQLite, trigger alert rules, and update the Main UI in real time.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleSwitchToLiveMode}
              className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shrink-0 transition-colors cursor-pointer"
            >
              Switch to Live Backend Mode
            </button>
          </div>
        )}

        {/* Inline Spawn Virtual ESP32 Creator */}
        {showSpawnModal && (
          <form
            onSubmit={handleSpawnNode}
            className="bg-white border border-border rounded-2xl p-5 shadow-sm grid grid-cols-1 md:grid-cols-4 gap-4 items-end"
          >
            <div>
              <label className="block text-[11px] font-bold text-text-muted uppercase tracking-wider mb-1">
                Device ID
              </label>
              <input
                type="text"
                value={newNodeId}
                onChange={(e) => setNewNodeId(e.target.value)}
                placeholder="ESP32_SIM_002"
                className="w-full bg-surface border border-border rounded-xl px-3 py-2 text-sm font-mono font-bold text-text focus:outline-none focus:border-primary"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-text-muted uppercase tracking-wider mb-1">
                Display Name
              </label>
              <input
                type="text"
                value={newNodeName}
                onChange={(e) => setNewNodeName(e.target.value)}
                placeholder="Virtual DWC Node"
                className="w-full bg-surface border border-border rounded-xl px-3 py-2 text-sm font-semibold text-text focus:outline-none focus:border-primary"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-text-muted uppercase tracking-wider mb-1">
                Hydroponic System
              </label>
              <select
                value={newNodeSystem}
                onChange={(e) => setNewNodeSystem(e.target.value)}
                className="w-full bg-surface border border-border rounded-xl px-3 py-2 text-sm font-bold text-text focus:outline-none focus:border-primary"
              >
                <option value="NFT">NFT</option>
                <option value="DWC">DWC</option>
                <option value="DUTCH_BUCKET">DUTCH_BUCKET</option>
                <option value="DRIP">DRIP</option>
                <option value="AEROPONICS">AEROPONICS</option>
                <option value="POLYHOUSE">POLYHOUSE</option>
              </select>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={busyControl === 'spawn'}
                className="btn-primary flex-1 h-10 text-xs"
              >
                {busyControl === 'spawn' ? 'Spawning...' : 'Create Node'}
              </button>
              <button
                type="button"
                onClick={() => setShowSpawnModal(false)}
                className="p-2.5 rounded-xl border border-border text-text-muted hover:text-text"
                title="Cancel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </form>
        )}

        {/* Node Controls Toolbar */}
        <div className="bg-white border border-border rounded-3xl p-4 shadow-xs flex flex-wrap items-center justify-between gap-4">
          {/* Left: Node Selector + Stream + Send Packet */}
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={activeNode.deviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              className="bg-surface border border-border text-text text-sm font-bold rounded-xl px-3.5 py-2 focus:outline-none focus:border-primary"
            >
              {nodesList.map((n) => (
                <option key={n.deviceId} value={n.deviceId}>
                  {n.deviceId} — {n.name} ({n.system})
                </option>
              ))}
            </select>

            {isBackendSynced && activeNode.deviceId !== 'ESP32_SIM_001' && (
              <button
                type="button"
                disabled={busyControl === 'delete'}
                onClick={() => void handleDeleteNode(activeNode.deviceId)}
                title="Delete spawned simulated node"
                className="p-2 rounded-xl border border-rose-200 bg-rose-50/60 text-rose-600 hover:bg-rose-100 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              disabled={busyControl === 'stream'}
              onClick={handleToggleStream}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer disabled:opacity-50 ${
                activeNode.isRunning
                  ? 'bg-rose-600 text-white hover:bg-rose-700 shadow-sm'
                  : 'bg-primary text-white hover:bg-primary-dark shadow-sm'
              }`}
            >
              {activeNode.isRunning ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-white" />
                  Stop Auto-Stream
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-white" />
                  Start Auto-Stream
                </>
              )}
            </button>

            <button
              type="button"
              disabled={busyControl === 'sample'}
              onClick={handleTriggerSample}
              className="btn-secondary text-xs h-9 px-3.5 flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5" />
              {busyControl === 'sample' ? 'Sending...' : 'Send Packet Now'}
            </button>
          </div>

          {/* Right: Interval Selector & Closed-Loop Physics Toggle */}
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-1.5 bg-surface border border-border rounded-xl p-1">
              <span className="text-[11px] font-bold text-text-muted px-2">
                Interval:
              </span>
              {INTERVAL_OPTIONS.map((opt) => (
                <button
                  key={opt.ms}
                  type="button"
                  onClick={() =>
                    handlePushPins(activeNode.deviceId, {
                      sensorIntervalMs: opt.ms,
                      pushImmediately: true,
                    })
                  }
                  className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold transition-all cursor-pointer ${
                    activeNode.sensorIntervalMs === opt.ms
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-text-muted hover:text-text'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() =>
                handlePushPins(activeNode.deviceId, {
                  closedLoopPhysics: !activeNode.closedLoopPhysics,
                  pushImmediately: true,
                })
              }
              className={`px-3.5 py-2 rounded-xl text-xs font-bold border flex items-center gap-2 transition-all cursor-pointer ${
                activeNode.closedLoopPhysics
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                  : 'bg-surface text-text-muted border-border'
              }`}
            >
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  activeNode.closedLoopPhysics ? 'bg-emerald-500' : 'bg-slate-400'
                }`}
              />
              Closed-Loop Physics: {activeNode.closedLoopPhysics ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>

        {/* Scenario Presets Bar */}
        <div className="bg-white border border-border rounded-3xl p-4 shadow-xs">
          <div className="flex items-center justify-between mb-2.5">
            <span className="text-xs font-black uppercase tracking-wider text-text-muted">
              Scenario Presets (1-Click Hardware &amp; Alert Testing)
            </span>
            <span className="text-[11px] text-text-muted font-mono">
              {isBackendSynced ? 'Synced with SQLite + SignalR' : 'Local Preview'}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            {SCENARIO_PRESETS.map((preset) => {
              const Icon = preset.icon;
              const isBusy = busyControl === `preset_${preset.id}`;
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleApplyPreset(preset.id, preset.label)}
                  className="p-3 rounded-2xl border border-border bg-surface/60 hover:bg-white hover:border-primary/60 transition-all text-left group cursor-pointer disabled:opacity-50"
                >
                  <div className="flex items-center gap-2">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        preset.tone === 'emerald'
                          ? 'text-emerald-600'
                          : preset.tone === 'sky'
                          ? 'text-sky-600'
                          : preset.tone === 'amber'
                          ? 'text-amber-600'
                          : 'text-rose-600'
                      }`}
                    />
                    <span className="text-xs font-bold text-text group-hover:text-primary truncate">
                      {preset.label}
                    </span>
                  </div>
                  <p className="text-[10px] text-text-muted mt-1 truncate">
                    {preset.desc}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Interactive ESP32 30-Pin Board & Server-Driven Relay Actuators */}
        <Esp32PinoutBoard
          node={activeNode}
          selectedGpio={selectedGpio}
          onSelectGpio={(gpio) => setSelectedGpio(gpio)}
          onCommandSent={refreshAll}
        />

        {/* Per-Pin Sensor Control Deck */}
        <SensorPinDeck
          key={activeNode.deviceId}
          node={activeNode}
          selectedGpio={selectedGpio}
          onPatchPins={(patch) => handlePushPins(activeNode.deviceId, patch)}
        />

        {/* Live Virtual Serial Monitor */}
        <SerialConsole
          deviceId={activeNode.deviceId}
          logs={effectiveLogs}
          onClear={handleClearLogs}
        />
      </div>
    </PageTransition>
  );
}
