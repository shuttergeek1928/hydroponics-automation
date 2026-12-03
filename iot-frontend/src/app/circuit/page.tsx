"use client";

import React, { useState } from "react";
import { Cpu, RefreshCw, Layers, Grid, Wifi, WifiOff } from "lucide-react";
import { useRealtime } from "@/lib/realtime";
import { useToast } from "@/components/ui/Toast";
import PageTransition from "@/components/PageTransition";
import LiveCircuitBoard from "@/components/LiveCircuitBoard";
import TinkercadStudio from "@/components/circuit/TinkercadStudio";

export default function CircuitDiagramPage() {
  const { devices, connectionStatus, useMock, refreshAll } = useRealtime();
  const { showToast } = useToast();

  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"tinkercad" | "quick">("tinkercad");
  const [syncing, setSyncing] = useState(false);

  const effectiveDeviceId =
    selectedDeviceId && devices.some((d) => d.deviceId === selectedDeviceId)
      ? selectedDeviceId
      : devices[0]?.deviceId || null;

  const selectedDevice =
    devices.find((d) => d.deviceId === effectiveDeviceId) || null;

  const handleSync = async () => {
    setSyncing(true);
    try {
      await refreshAll();
      showToast("Telemetry & device list synchronized", "success");
    } catch {
      showToast("Failed to synchronize telemetry", "error");
    } finally {
      setSyncing(false);
    }
  };

  return (
    <PageTransition>
      <div className="h-[calc(100vh-7.5rem)] pb-4 flex flex-col overflow-hidden">
        {/* Fixed Header section */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-4 shrink-0">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold tracking-tight text-text flex items-center gap-3">
                <Cpu className="w-7 h-7 text-primary" />
                Circuit &amp; Breadboard Studio
              </h1>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                  useMock
                    ? "bg-amber-50 text-amber-700 border-amber-200"
                    : connectionStatus === "connected"
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-rose-50 text-rose-700 border-rose-200"
                }`}
              >
                {useMock || connectionStatus === "connected" ? (
                  <Wifi className="w-3 h-3" />
                ) : (
                  <WifiOff className="w-3 h-3" />
                )}
                {useMock
                  ? "Mock Mode"
                  : connectionStatus === "connected"
                  ? "Live SignalR"
                  : connectionStatus}
              </span>
            </div>
            <p className="text-text-muted text-xs mt-0.5">
              Interactive Tinkercad-style breadboard simulator, netlist continuity evaluator, and real-time hardware telemetry.
            </p>
          </div>

          {/* View Switcher & Device Select */}
          <div className="flex flex-wrap items-center gap-3">
            {/* Mode Selector */}
            <div className="flex items-center gap-1 bg-white border border-border p-1 rounded-xl shadow-xs">
              <button
                onClick={() => setViewMode("tinkercad")}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  viewMode === "tinkercad"
                    ? "bg-primary text-white shadow-sm"
                    : "text-text-muted hover:text-text hover:bg-surface"
                }`}
              >
                <Grid className="w-3.5 h-3.5" />
                Tinkercad Studio
              </button>
              <button
                onClick={() => setViewMode("quick")}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  viewMode === "quick"
                    ? "bg-primary text-white shadow-sm"
                    : "text-text-muted hover:text-text hover:bg-surface"
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                Quick Schematic
              </button>
            </div>

            {/* Device Selector Dropdown */}
            {devices.length > 0 && (
              <select
                value={effectiveDeviceId || ""}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                className="bg-white border border-border text-text text-sm rounded-xl focus:ring-primary focus:border-primary block p-2.5 shadow-xs"
              >
                {devices.map((dev) => (
                  <option key={dev.deviceId} value={dev.deviceId}>
                    {dev.name} ({dev.system})
                  </option>
                ))}
              </select>
            )}

            <button
              onClick={handleSync}
              disabled={syncing}
              className="btn-secondary text-xs h-10 px-4 flex items-center gap-2 disabled:opacity-60"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`}
              />
              {syncing ? "Syncing..." : "Sync Telemetry"}
            </button>
          </div>
        </div>

        {/* Main Studio Area (Fills remaining height, inner scroll only) */}
        <div className="flex-1 min-h-0 overflow-hidden">
          {viewMode === "tinkercad" ? (
            <TinkercadStudio device={selectedDevice} />
          ) : (
            <div className="h-full overflow-y-auto">
              <LiveCircuitBoard device={selectedDevice} />
            </div>
          )}
        </div>
      </div>
    </PageTransition>
  );
}
