// src/app/settings/page.tsx
"use client";

import React, { useState } from "react";
import { motion } from "framer-motion";
import {
  Database,
  Sliders,
  RefreshCw,
  Cpu,
  FlaskConical,
  Gauge,
  Save,
} from "lucide-react";
import { api, DEFAULT_SETTINGS } from "@/lib/api";
import { useRealtime } from "@/lib/realtime";
import { useToast } from "@/components/ui/Toast";
import PageTransition from "@/components/PageTransition";

interface SettingsDraft {
  backendUrl?: string;
  useMock?: boolean;
  phOffset?: string;
  tdsFactor?: string;
  phMin?: string;
  phMax?: string;
  tdsMin?: string;
  tdsMax?: string;
  tempMin?: string;
  tempMax?: string;
  waterLevelMin?: string;
  humidityMin?: string;
  humidityMax?: string;
}

export default function SettingsPage() {
  const { settings, loading, refreshAll } = useRealtime();
  const { showToast } = useToast();

  const [saving, setSaving] = useState(false);
  const [edits, setEdits] = useState<SettingsDraft>({});

  const backendUrl = edits.backendUrl ?? settings.backendUrl;
  const useMock = edits.useMock ?? settings.useMock;
  const phOffset = edits.phOffset ?? settings.calibrationPhOffset.toString();
  const tdsFactor = edits.tdsFactor ?? settings.calibrationTdsFactor.toString();
  const phMin = edits.phMin ?? settings.phMin.toString();
  const phMax = edits.phMax ?? settings.phMax.toString();
  const tdsMin = edits.tdsMin ?? settings.tdsMin.toString();
  const tdsMax = edits.tdsMax ?? settings.tdsMax.toString();
  const tempMin = edits.tempMin ?? settings.tempMin.toString();
  const tempMax = edits.tempMax ?? settings.tempMax.toString();
  const waterLevelMin =
    edits.waterLevelMin ?? settings.waterLevelMin.toString();
  const humidityMin = edits.humidityMin ?? settings.humidityMin.toString();
  const humidityMax = edits.humidityMax ?? settings.humidityMax.toString();

  const updateEdit = <K extends keyof SettingsDraft>(
    key: K,
    value: SettingsDraft[K]
  ) => {
    setEdits((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const normalizedUrl = api.normalizeBaseUrl(backendUrl);
      await api.updateSettings({
        backendUrl: normalizedUrl,
        useMock,
        calibrationPhOffset: parseFloat(phOffset) || 0,
        calibrationTdsFactor: parseFloat(tdsFactor) || 1,
        phMin: parseFloat(phMin),
        phMax: parseFloat(phMax),
        tdsMin: parseInt(tdsMin, 10),
        tdsMax: parseInt(tdsMax, 10),
        tempMin: parseFloat(tempMin),
        tempMax: parseFloat(tempMax),
        waterLevelMin: parseFloat(waterLevelMin),
        humidityMin: parseFloat(humidityMin),
        humidityMax: parseFloat(humidityMax),
      });
      setEdits({});
      await refreshAll();
      showToast(
        "System parameters and connection options updated!",
        "success"
      );
    } catch (err) {
      console.error(err);
      showToast(
        "Saved locally; failed to sync settings to backend API.",
        "warning"
      );
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefaults = async () => {
    setSaving(true);
    try {
      localStorage.removeItem("hf_settings");
      await api.updateSettings(DEFAULT_SETTINGS);
      setEdits({});
      await refreshAll();
      showToast("Restored default HydroFlow settings.", "info");
    } catch {
      showToast("Restored local defaults.", "info");
    } finally {
      setSaving(false);
    }
  };

  return (
    <PageTransition>
      {/* Header section */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-text">
            System Settings
          </h1>
          <p className="text-text-muted mt-1">
            Configure networking, calibrate sensor offsets, and manage ideal
            cultivation parameters.
          </p>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleResetDefaults()}
          className="btn-secondary text-xs h-10 px-4 flex items-center gap-2 self-start md:self-auto bg-white hover:border-danger hover:text-danger"
        >
          Restore Defaults
        </button>
      </div>

      {loading && !settings ? (
        <div className="flex-1 flex items-center justify-center min-h-[300px]">
          <RefreshCw className="w-8 h-8 text-primary animate-spin" />
        </div>
      ) : (
        <form onSubmit={handleSave} className="space-y-8">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            {/* Connection and Calibration column */}
            <div className="lg:col-span-2 space-y-6">
              {/* Connection configuration */}
              <div className="bg-white border border-border rounded-3xl p-6 shadow-xs space-y-4">
                <h2 className="text-base font-bold text-text flex items-center gap-2 border-b border-border/50 pb-3">
                  <Database className="w-5 h-5 text-primary" /> Connection &
                  Data Source
                </h2>

                <div>
                  <label className="block text-xs font-bold text-text-muted uppercase tracking-wider mb-2">
                    Application Mode
                  </label>
                  <div className="grid grid-cols-2 gap-4 bg-surface p-1 rounded-2xl border border-border">
                    <button
                      type="button"
                      onClick={() => updateEdit("useMock", true)}
                      className={`py-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                        useMock
                          ? "bg-white text-primary-dark shadow-xs"
                          : "text-text-muted hover:text-text"
                      }`}
                    >
                      Demo Simulation Mode
                    </button>
                    <button
                      type="button"
                      onClick={() => updateEdit("useMock", false)}
                      className={`py-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                        !useMock
                          ? "bg-white text-primary-dark shadow-xs"
                          : "text-text-muted hover:text-text"
                      }`}
                    >
                      Live Backend API Mode
                    </button>
                  </div>
                </div>

                {!useMock && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    className="space-y-2 pt-2"
                  >
                    <label className="block text-xs font-bold text-text-muted uppercase tracking-wider">
                      Local Backend API Host Address
                    </label>
                    <input
                      type="url"
                      value={backendUrl}
                      onChange={(e) => updateEdit("backendUrl", e.target.value)}
                      placeholder="http://192.168.1.26:5119"
                      className="w-full bg-surface border border-border px-4 py-3.5 rounded-2xl text-xs font-mono focus:outline-none focus:border-primary"
                      required={!useMock}
                    />
                    <span className="block text-[10px] text-text-muted leading-relaxed font-semibold">
                      Enter the base host URL (without <code>/api</code>). Ensure
                      your ESP32 controller and backend host are on the same
                      local Wi-Fi and bind with{" "}
                      <code>dotnet run --urls=&quot;http://0.0.0.0:5119&quot;</code>.
                    </span>
                  </motion.div>
                )}
              </div>

              {/* Hardware Calibration parameters */}
              <div className="bg-white border border-border rounded-3xl p-6 shadow-xs space-y-6">
                <div>
                  <h2 className="text-base font-bold text-text flex items-center gap-2 border-b border-border/50 pb-3">
                    <Sliders className="w-5 h-5 text-primary" /> Hardware Sensor
                    Calibration
                  </h2>
                  <p className="text-xs text-text-muted mt-1 leading-relaxed">
                    Adjust offsets directly in the UI layer. Telemetry received
                    from microcontrollers will be run through these
                    mathematical offsets before rendering.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                  {/* pH offset */}
                  <div className="bg-surface/50 border border-border/80 p-5 rounded-2xl">
                    <h3 className="font-bold text-xs text-text uppercase flex items-center gap-2 mb-3">
                      <FlaskConical className="w-4 h-4 text-primary" /> pH Probe
                      Calibration
                    </h3>
                    <label className="text-[10px] font-bold text-text-muted block mb-1.5">
                      Linear Offset Value
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={phOffset}
                      onChange={(e) => updateEdit("phOffset", e.target.value)}
                      className="w-full bg-white border border-border px-3 py-2 rounded-xl text-xs focus:outline-none focus:border-primary font-mono font-bold"
                    />
                    <span className="block text-[9px] text-text-muted mt-2">
                      Corrects probe reading:{" "}
                      <code>output = reading + {phOffset}</code>
                    </span>
                  </div>

                  {/* TDS scale factor */}
                  <div className="bg-surface/50 border border-border/80 p-5 rounded-2xl">
                    <h3 className="font-bold text-xs text-text uppercase flex items-center gap-2 mb-3">
                      <Gauge className="w-4 h-4 text-indigo-600" /> TDS Probe
                      Scale Factor
                    </h3>
                    <label className="text-[10px] font-bold text-text-muted block mb-1.5">
                      Scaling Multiplier
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={tdsFactor}
                      onChange={(e) => updateEdit("tdsFactor", e.target.value)}
                      className="w-full bg-white border border-border px-3 py-2 rounded-xl text-xs focus:outline-none focus:border-primary font-mono font-bold"
                    />
                    <span className="block text-[9px] text-text-muted mt-2">
                      Corrects solid scaling:{" "}
                      <code>output = reading * {tdsFactor}</code>
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Crop Threshold limits settings */}
            <div className="lg:col-span-1 space-y-6">
              <div className="bg-white border border-border rounded-3xl p-5 shadow-xs">
                <h2 className="text-base font-bold text-text mb-2 flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-primary" /> Crop Target Limits
                </h2>
                <p className="text-xs text-text-muted mb-4 leading-relaxed">
                  Update default agricultural operating targets across the
                  dashboard.
                </p>

                <div className="space-y-4">
                  {/* pH range */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-text-muted block">
                      pH Limits
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        step="0.1"
                        value={phMin}
                        onChange={(e) => updateEdit("phMin", e.target.value)}
                        placeholder="Min"
                        className="bg-surface border border-border px-3 py-2 rounded-xl text-xs focus:outline-none font-mono focus:border-primary text-center"
                        required
                      />
                      <input
                        type="number"
                        step="0.1"
                        value={phMax}
                        onChange={(e) => updateEdit("phMax", e.target.value)}
                        placeholder="Max"
                        className="bg-surface border border-border px-3 py-2 rounded-xl text-xs focus:outline-none font-mono focus:border-primary text-center"
                        required
                      />
                    </div>
                  </div>

                  {/* TDS range */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-text-muted block">
                      TDS Target (ppm)
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        value={tdsMin}
                        onChange={(e) => updateEdit("tdsMin", e.target.value)}
                        placeholder="Min"
                        className="bg-surface border border-border px-3 py-2 rounded-xl text-xs focus:outline-none font-mono focus:border-primary text-center"
                        required
                      />
                      <input
                        type="number"
                        value={tdsMax}
                        onChange={(e) => updateEdit("tdsMax", e.target.value)}
                        placeholder="Max"
                        className="bg-surface border border-border px-3 py-2 rounded-xl text-xs focus:outline-none font-mono focus:border-primary text-center"
                        required
                      />
                    </div>
                  </div>

                  {/* Temp range */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-text-muted block">
                      Temperature Target (°C)
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        step="0.5"
                        value={tempMin}
                        onChange={(e) => updateEdit("tempMin", e.target.value)}
                        placeholder="Min"
                        className="bg-surface border border-border px-3 py-2 rounded-xl text-xs focus:outline-none font-mono focus:border-primary text-center"
                        required
                      />
                      <input
                        type="number"
                        step="0.5"
                        value={tempMax}
                        onChange={(e) => updateEdit("tempMax", e.target.value)}
                        placeholder="Max"
                        className="bg-surface border border-border px-3 py-2 rounded-xl text-xs focus:outline-none font-mono focus:border-primary text-center"
                        required
                      />
                    </div>
                  </div>

                  {/* Water Level min */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-text-muted block">
                      Water Level Minimum (%)
                    </label>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      max="100"
                      value={waterLevelMin}
                      onChange={(e) =>
                        updateEdit("waterLevelMin", e.target.value)
                      }
                      placeholder="Min %"
                      className="w-full bg-surface border border-border px-3 py-2 rounded-xl text-xs focus:outline-none font-mono focus:border-primary text-center"
                      required
                    />
                  </div>

                  {/* Humidity range */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-text-muted block">
                      Ambient Humidity Target (%)
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        step="1"
                        min="0"
                        max="100"
                        value={humidityMin}
                        onChange={(e) =>
                          updateEdit("humidityMin", e.target.value)
                        }
                        placeholder="Min"
                        className="bg-surface border border-border px-3 py-2 rounded-xl text-xs focus:outline-none font-mono focus:border-primary text-center"
                        required
                      />
                      <input
                        type="number"
                        step="1"
                        min="0"
                        max="100"
                        value={humidityMax}
                        onChange={(e) =>
                          updateEdit("humidityMax", e.target.value)
                        }
                        placeholder="Max"
                        className="bg-surface border border-border px-3 py-2 rounded-xl text-xs focus:outline-none font-mono focus:border-primary text-center"
                        required
                      />
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={saving}
                  className="w-full btn-primary h-11 text-xs font-bold flex items-center justify-center gap-2 mt-6 shadow-md"
                >
                  <Save className="w-4 h-4" />{" "}
                  {saving ? "Saving..." : "Save System Settings"}
                </button>
              </div>
            </div>
          </div>
        </form>
      )}
    </PageTransition>
  );
}
