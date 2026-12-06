// src/app/devices/page.tsx
"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  Cpu,
  RefreshCw,
  Search,
  Filter,
  ArrowUpRight,
  HelpCircle,
  Pencil,
  Trash2,
  X,
  Check,
} from "lucide-react";
import { api } from "@/lib/api";
import { useRealtime } from "@/lib/realtime";
import { useToast } from "@/components/ui/Toast";
import { SYSTEM_TYPE_LABELS } from "@/lib/agronomy";
import type { Device, SystemType } from "@/lib/types";
import { formatRelativeTime, isSensorEnabled } from "@/lib/utils";
import PageTransition from "@/components/PageTransition";

const SYSTEM_OPTIONS: SystemType[] = [
  "NFT",
  "DWC",
  "DUTCH_BUCKET",
  "DRIP",
  "AEROPONICS",
  "POLYHOUSE",
];

function getSystemBadgeStyle(system: string): string {
  switch (system) {
    case "POLYHOUSE":
      return "bg-emerald-50 text-emerald-700 border-emerald-200";
    case "DUTCH_BUCKET":
      return "bg-amber-50 text-amber-700 border-amber-200";
    case "DWC":
      return "bg-cyan-50 text-cyan-700 border-cyan-200";
    case "DRIP":
      return "bg-orange-50 text-orange-700 border-orange-200";
    case "AEROPONICS":
      return "bg-violet-50 text-violet-700 border-violet-200";
    default:
      return "bg-surface text-text-muted border-border";
  }
}

export default function DevicesPage() {
  const { devices, loading, refreshAll } = useRealtime();
  const { showToast } = useToast();
  const [statusFilter, setStatusFilter] = useState<"all" | "online" | "offline">("all");
  const [systemFilter, setSystemFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [showHelper, setShowHelper] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // Edit & Delete Modal state
  const [editingDevice, setEditingDevice] = useState<Device | null>(null);
  const [editName, setEditName] = useState("");
  const [editSystem, setEditSystem] = useState<SystemType>("NFT");
  const [deletingDevice, setDeletingDevice] = useState<Device | null>(null);
  const [mutating, setMutating] = useState(false);

  const openEditModal = (device: Device) => {
    setEditingDevice(device);
    setEditName(device.name || device.deviceId);
    const sys = (device.system || "NFT") as SystemType;
    setEditSystem(SYSTEM_OPTIONS.includes(sys) ? sys : "NFT");
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDevice || mutating) return;
    setMutating(true);
    try {
      await api.updateDevice(editingDevice.deviceId, {
        name: editName.trim() || editingDevice.deviceId,
        system: editSystem,
      });
      await refreshAll();
      showToast(`Updated "${editingDevice.deviceId}" configuration`, "success");
      setEditingDevice(null);
    } catch {
      showToast("Failed to update device metadata", "error");
    } finally {
      setMutating(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingDevice || mutating) return;
    setMutating(true);
    try {
      await api.deleteDevice(deletingDevice.deviceId);
      await refreshAll();
      showToast(`Deleted controller "${deletingDevice.deviceId}"`, "info");
      setDeletingDevice(null);
    } catch {
      showToast("Failed to delete controller", "error");
    } finally {
      setMutating(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      await refreshAll();
      showToast("Device registry synchronized", "success");
    } catch {
      showToast("Failed to sync devices", "error");
    } finally {
      setSyncing(false);
    }
  };

  const totalCount = devices.length;
  const onlineCount = devices.filter((d) => d.isOnline).length;
  const offlineCount = totalCount - onlineCount;

  const systems = useMemo(
    () => Array.from(new Set(devices.map((d) => d.system || "NFT"))),
    [devices]
  );

  const filteredDevices = useMemo(
    () =>
      devices.filter((device) => {
        const sysName = device.system || "NFT";
        const devName = device.name || device.deviceId;
        const matchesStatus =
          statusFilter === "all" ||
          (statusFilter === "online" && device.isOnline) ||
          (statusFilter === "offline" && !device.isOnline);

        const matchesSystem =
          systemFilter === "all" || sysName === systemFilter;

        const q = searchQuery.toLowerCase();
        const matchesSearch =
          devName.toLowerCase().includes(q) ||
          device.deviceId.toLowerCase().includes(q) ||
          sysName.toLowerCase().includes(q);

        return matchesStatus && matchesSystem && matchesSearch;
      }),
    [devices, statusFilter, systemFilter, searchQuery]
  );

  return (
    <PageTransition>
      {/* Header section */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-text">
            Controllers & Devices
          </h1>
          <p className="text-text-muted mt-1">
            Manage connected microcontrollers and monitor their active telemetry status.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => setShowHelper(!showHelper)}
            className="btn-secondary text-xs h-10 px-4 flex items-center gap-2"
          >
            <HelpCircle className="w-4 h-4 text-primary" />
            Auto-Register Guide
          </button>
          <button
            onClick={handleSync}
            disabled={syncing}
            className="btn-primary text-xs h-10 px-4 flex items-center gap-2"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading || syncing ? "animate-spin" : ""}`}
            />
            Sync Devices
          </button>
        </div>
      </div>

      {/* Auto Registration Help Card */}
      {showHelper && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          className="mb-8 p-6 bg-primary-light/50 border border-primary/20 rounded-2xl text-primary-dark text-sm relative"
        >
          <button
            onClick={() => setShowHelper(false)}
            className="absolute top-4 right-4 text-text-muted hover:text-text"
            aria-label="Close guide"
          >
            ✕
          </button>
          <h3 className="font-bold text-base mb-2 flex items-center gap-2">
            <Cpu className="w-5 h-5 text-primary" /> How to connect a new ESP32 controller?
          </h3>
          <p className="mb-3 opacity-90 leading-relaxed">
            HydroFlow features <strong>auto-provisioning</strong>. To spin up and link a new
            controller node, you do not need to register it manually on the dashboard.
            Simply program your ESP32 (or launch a virtual node in the{" "}
            <Link href="/simulator" className="underline font-semibold">
              Hardware Simulator
            </Link>
            ):
          </p>
          <ol className="list-decimal pl-5 space-y-1.5 opacity-90 font-medium">
            <li>Configure your firmware variables (<code>deviceID</code>, <code>ssid</code>, <code>password</code>).</li>
            <li>Set the <code>serverURL</code> matching your backend endpoint (e.g., <code>http://192.168.1.26:5119/api</code>).</li>
            <li>Power on the ESP32. The first <code>/sensor-data</code> POST request auto-registers the device row instantly via SignalR.</li>
          </ol>
        </motion.div>
      )}

      {/* Counters Grid */}
      <div className="grid grid-cols-3 gap-4 mb-8">
        <div className="bg-white border border-border p-4 rounded-2xl shadow-xs">
          <span className="block text-[11px] font-bold text-text-muted uppercase tracking-wider">
            Total Configured
          </span>
          <span className="text-3xl font-extrabold text-text mt-1 block">
            {totalCount}
          </span>
        </div>
        <div className="bg-white border border-border p-4 rounded-2xl shadow-xs">
          <span className="block text-[11px] font-bold text-primary uppercase tracking-wider flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-primary animate-pulse" /> Online Nodes
          </span>
          <span className="text-3xl font-extrabold text-primary-dark mt-1 block">
            {onlineCount}
          </span>
        </div>
        <div className="bg-white border border-border p-4 rounded-2xl shadow-xs">
          <span className="block text-[11px] font-bold text-danger uppercase tracking-wider flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-danger" /> Offline Nodes
          </span>
          <span className="text-3xl font-extrabold text-danger mt-1 block">
            {offlineCount}
          </span>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white border border-border rounded-2xl p-4 mb-8 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-xs">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-text-muted" />
          <input
            type="text"
            placeholder="Search by ID, name or cultivation group..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2 border border-border rounded-xl text-sm focus:outline-none focus:border-primary bg-surface/50 focus:bg-white transition-colors"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Status Filter */}
          <div className="flex items-center gap-1.5 bg-surface p-1 rounded-xl border border-border">
            <button
              onClick={() => setStatusFilter("all")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                statusFilter === "all"
                  ? "bg-white text-text shadow-xs"
                  : "text-text-muted hover:text-text"
              }`}
            >
              All
            </button>
            <button
              onClick={() => setStatusFilter("online")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                statusFilter === "online"
                  ? "bg-white text-primary-dark shadow-xs"
                  : "text-text-muted hover:text-text"
              }`}
            >
              Online
            </button>
            <button
              onClick={() => setStatusFilter("offline")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                statusFilter === "offline"
                  ? "bg-white text-danger shadow-xs"
                  : "text-text-muted hover:text-text"
              }`}
            >
              Offline
            </button>
          </div>

          {/* System Select Filter */}
          <div className="relative">
            <select
              value={systemFilter}
              onChange={(e) => setSystemFilter(e.target.value)}
              className="appearance-none bg-surface border border-border px-4 pr-8 py-2 rounded-xl text-xs font-semibold text-text focus:outline-none focus:border-primary cursor-pointer"
            >
              <option value="all">All Systems</option>
              {systems.map((sys) => (
                <option key={sys} value={sys}>
                  {sys}
                </option>
              ))}
            </select>
            <Filter className="absolute right-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-text-muted pointer-events-none" />
          </div>
        </div>
      </div>

      {/* Devices Grid List */}
      {loading && devices.length === 0 ? (
        <div className="flex justify-center py-20 text-primary font-medium animate-pulse">
          Syncing device list...
        </div>
      ) : filteredDevices.length === 0 ? (
        <div className="text-center py-20 bg-white rounded-3xl border border-border">
          <Cpu className="w-12 h-12 text-text-muted mx-auto mb-4" />
          <p className="text-lg font-bold text-text">
            No controllers match filters
          </p>
          <p className="text-sm text-text-muted mt-1">
            Try resetting search string or active status settings.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredDevices.map((device) => {
            const latest = device.sensorReadings?.[0];
            const activeStr = device.activeSensors ?? latest?.activeSensors;
            const tempEnabled = isSensorEnabled(activeStr, "temperature");
            const phEnabled = isSensorEnabled(activeStr, "ph");
            const sysName = device.system || "NFT";

            return (
              <motion.div
                key={device.deviceId}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                whileHover={{ y: -3 }}
                className="bg-white border border-border rounded-3xl p-6 shadow-xs flex flex-col justify-between hover:shadow-md transition-all relative overflow-hidden group"
              >
                {/* Visual Accent */}
                <div
                  className={`absolute top-0 left-0 right-0 h-1.5 ${
                    device.isOnline ? "bg-primary" : "bg-danger"
                  }`}
                />

                <div>
                  <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-text-muted font-mono bg-surface px-2.5 py-1 rounded-lg border border-border">
                        {device.deviceId}
                      </span>
                      {device.isSimulated && (
                        <span className="text-[10px] font-bold uppercase tracking-wider bg-info/10 text-info px-2 py-0.5 rounded-md">
                          Simulated
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {device.isOnline ? (
                        <>
                          <span className="w-2 h-2 rounded-full bg-primary animate-pulse" />
                          <span className="text-xs font-semibold text-primary">
                            Online
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="w-2 h-2 rounded-full bg-danger" />
                          <span className="text-xs font-semibold text-danger">
                            Offline
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <h3 className="text-xl font-bold text-text mb-1.5 group-hover:text-primary transition-colors flex items-center gap-1">
                    {device.name || device.deviceId}
                  </h3>
                  <div className="mb-4 flex items-center gap-2">
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-lg text-[10px] font-bold uppercase tracking-wider border ${getSystemBadgeStyle(
                        sysName
                      )}`}
                    >
                      {sysName}
                    </span>
                  </div>

                  {/* Quick telemetry overview */}
                  <div className="grid grid-cols-2 gap-4 mb-4">
                    <div className="bg-surface/50 border border-border/60 p-3 rounded-2xl">
                      <span className="block text-[10px] font-bold text-text-muted uppercase tracking-wider">
                        Water Temp
                      </span>
                      <span
                        className={`text-base font-extrabold mt-1 block ${
                          !tempEnabled ? "text-text-muted text-sm" : "text-text"
                        }`}
                      >
                        {!tempEnabled
                          ? "Disabled"
                          : latest
                          ? `${(latest.temperature ?? 0).toFixed(1)}°C`
                          : "--"}
                      </span>
                    </div>
                    <div className="bg-surface/50 border border-border/60 p-3 rounded-2xl">
                      <span className="block text-[10px] font-bold text-text-muted uppercase tracking-wider">
                        pH Balance
                      </span>
                      <span
                        className={`text-base font-extrabold mt-1 block ${
                          !phEnabled ? "text-text-muted text-sm" : "text-text"
                        }`}
                      >
                        {!phEnabled
                          ? "Disabled"
                          : latest
                          ? (latest.ph ?? 0).toFixed(2)
                          : "--"}
                      </span>
                    </div>
                  </div>

                  {/* Active Hardware States */}
                  <div className="flex items-center justify-between text-xs font-medium text-text-muted border-t border-border/50 pt-4 mb-5">
                    <div className="flex items-center gap-4">
                      <div className="flex items-center gap-2">
                        <div
                          className={`w-2.5 h-2.5 rounded-full ${
                            latest?.pumpState === "on"
                              ? "bg-primary animate-pulse"
                              : "bg-border"
                          }`}
                        />
                        <span>
                          Pump:{" "}
                          <strong className="text-text uppercase">
                            {latest?.pumpState || "off"}
                          </strong>
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <div
                          className={`w-2.5 h-2.5 rounded-full ${
                            latest?.ledState === "on"
                              ? "bg-orange-500 animate-pulse"
                              : "bg-border"
                          }`}
                        />
                        <span>
                          Lights:{" "}
                          <strong className="text-text uppercase">
                            {latest?.ledState || "off"}
                          </strong>
                        </span>
                      </div>
                    </div>
                    <span className="text-[10px] text-text-muted">
                      {formatRelativeTime(device.lastSeen)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 mt-auto">
                  <Link
                    href={`/devices/detail?id=${encodeURIComponent(device.deviceId)}`}
                    className="flex-1 text-center py-2.5 rounded-xl text-xs font-bold text-primary bg-primary-light hover:bg-primary hover:text-white transition-all flex items-center justify-center gap-1.5"
                  >
                    Manage Controller
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => openEditModal(device)}
                    title="Edit device name & system"
                    className="p-2.5 rounded-xl border border-border bg-surface text-text-muted hover:text-primary hover:border-primary/40 transition-colors cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeletingDevice(device)}
                    title="Delete device"
                    className="p-2.5 rounded-xl border border-border bg-surface text-text-muted hover:text-danger hover:border-danger/40 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </motion.div>
            );
          })}
        </div>
      )}

      {/* Edit Device Modal */}
      {editingDevice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white border border-border rounded-3xl p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-text flex items-center gap-2">
                <Pencil className="w-4 h-4 text-primary" /> Edit Controller
              </h3>
              <button
                type="button"
                onClick={() => setEditingDevice(null)}
                className="p-1.5 rounded-lg border border-border text-text-muted hover:text-text"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-text-muted uppercase tracking-wider mb-1">
                  Device ID
                </label>
                <input
                  type="text"
                  disabled
                  value={editingDevice.deviceId}
                  className="w-full bg-surface/60 border border-border px-3.5 py-2.5 rounded-xl text-xs font-mono text-text-muted"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-text-muted uppercase tracking-wider mb-1">
                  Display Name
                </label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full bg-surface border border-border px-3.5 py-2.5 rounded-xl text-xs font-semibold text-text focus:outline-none focus:border-primary"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-text-muted uppercase tracking-wider mb-1">
                  Cultivation System
                </label>
                <select
                  value={editSystem}
                  onChange={(e) => setEditSystem(e.target.value as SystemType)}
                  className="w-full bg-surface border border-border px-3.5 py-2.5 rounded-xl text-xs font-bold text-text focus:outline-none focus:border-primary"
                >
                  {SYSTEM_OPTIONS.map((sys) => (
                    <option key={sys} value={sys}>
                      {sys} — {SYSTEM_TYPE_LABELS[sys]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingDevice(null)}
                  className="btn-secondary flex-1 h-10 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={mutating}
                  className="btn-primary flex-1 h-10 text-xs flex items-center justify-center gap-1.5"
                >
                  <Check className="w-4 h-4" />
                  {mutating ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingDevice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white border border-border rounded-3xl p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-lg font-bold text-danger flex items-center gap-2">
                <Trash2 className="w-4 h-4" /> Delete Controller?
              </h3>
              <button
                type="button"
                onClick={() => setDeletingDevice(null)}
                className="p-1.5 rounded-lg border border-border text-text-muted hover:text-text"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-text-muted leading-relaxed mb-5">
              This will permanently remove{" "}
              <strong className="text-text">{deletingDevice.name || deletingDevice.deviceId}</strong>{" "}
              (<code className="font-mono">{deletingDevice.deviceId}</code>) and its telemetry history from the registry.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setDeletingDevice(null)}
                className="btn-secondary flex-1 h-10 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={mutating}
                onClick={() => void handleConfirmDelete()}
                className="flex-1 h-10 rounded-xl bg-danger hover:bg-danger/90 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
              >
                {mutating ? "Deleting..." : "Confirm Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </PageTransition>
  );
}
