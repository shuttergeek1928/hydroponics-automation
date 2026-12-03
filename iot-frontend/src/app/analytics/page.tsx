// src/app/analytics/page.tsx
"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  Download,
  RefreshCw,
  Cpu,
  TrendingUp,
  Thermometer,
  FlaskConical,
  Gauge,
  Droplet,
} from "lucide-react";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  CartesianGrid,
} from "recharts";
import { api, generateCsvExport, SensorReading } from "@/lib/api";
import { useRealtime } from "@/lib/realtime";
import { useToast } from "@/components/ui/Toast";
import { isSensorEnabled, useHydrated } from "@/lib/utils";
import PageTransition from "@/components/PageTransition";

export default function AnalyticsPage() {
  const { devices, loading, refreshAll } = useRealtime();
  const { showToast } = useToast();

  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");
  const [historyReadings, setHistoryReadings] = useState<SensorReading[]>([]);
  const [loadingHistory, setLoadingHistory] = useState<boolean>(false);
  const [chartType, setChartType] = useState<"nutrients" | "climate">(
    "climate"
  );
  const mounted = useHydrated();

  const effectiveDeviceId = selectedDeviceId || devices[0]?.deviceId || "";

  const loadHistory = useCallback(
    async (devId: string) => {
      if (!devId) return;
      setLoadingHistory(true);
      try {
        const history = await api.getSensorHistory(devId, 24);
        setHistoryReadings(Array.isArray(history) ? history : []);
      } catch (err) {
        console.error(err);
        showToast("Failed to load 24h sensor history.", "error");
      } finally {
        setLoadingHistory(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (!effectiveDeviceId) return;
    let cancelled = false;
    (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setLoadingHistory(true);
      try {
        const history = await api.getSensorHistory(effectiveDeviceId, 24);
        if (!cancelled) {
          setHistoryReadings(Array.isArray(history) ? history : []);
        }
      } catch (err) {
        console.error(err);
        if (!cancelled) {
          showToast("Failed to load 24h sensor history.", "error");
        }
      } finally {
        if (!cancelled) {
          setLoadingHistory(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [effectiveDeviceId, showToast]);

  const selectedDevice = useMemo(
    () => devices.find((d) => d.deviceId === effectiveDeviceId),
    [devices, effectiveDeviceId]
  );

  // Combine fetched 24h history with live incoming SignalR readings
  const readings = useMemo(() => {
    const byId = new Map<string, SensorReading>();
    for (const r of historyReadings) {
      byId.set(String(r.id), r);
    }
    for (const r of selectedDevice?.sensorReadings || []) {
      byId.set(String(r.id), r);
    }
    return Array.from(byId.values()).sort(
      (a, b) =>
        new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
  }, [historyReadings, selectedDevice?.sensorReadings]);

  const chartData = useMemo(() => [...readings].reverse(), [readings]);

  const handleReload = async () => {
    await refreshAll();
    if (effectiveDeviceId) {
      await loadHistory(effectiveDeviceId);
    }
    showToast("Analytics dataset reloaded.", "success");
  };

  const handleCsvExport = () => {
    if (!selectedDevice) {
      showToast("Please select a device to export.", "warning");
      return;
    }
    if (readings.length === 0) {
      showToast("No readings available to export.", "warning");
      return;
    }

    const csvContent = generateCsvExport({
      ...selectedDevice,
      sensorReadings: readings,
    });
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute(
      "download",
      `${selectedDevice.deviceId}_telemetry_${new Date()
        .toISOString()
        .slice(0, 10)}.csv`
    );
    link.style.visibility = "hidden";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast(
      `Exported ${readings.length} telemetry row(s) to CSV.`,
      "success"
    );
  };

  const aggs = useMemo(() => {
    if (readings.length === 0) return null;
    const deviceActive = selectedDevice?.activeSensors;

    const temps = readings
      .filter((r) => isSensorEnabled(r.activeSensors ?? deviceActive, "temperature"))
      .map((r) => r.temperature ?? 0);
    const phs = readings
      .filter((r) => isSensorEnabled(r.activeSensors ?? deviceActive, "ph"))
      .map((r) => r.ph ?? 0);
    const tdss = readings
      .filter((r) => isSensorEnabled(r.activeSensors ?? deviceActive, "tds"))
      .map((r) => r.tds ?? 0);
    const levels = readings
      .filter((r) => isSensorEnabled(r.activeSensors ?? deviceActive, "waterLevel"))
      .map((r) => r.waterLevel ?? 0);

    return {
      tempAvg: temps.length ? temps.reduce((a, b) => a + b, 0) / temps.length : null,
      tempMax: temps.length ? Math.max(...temps) : null,
      tempMin: temps.length ? Math.min(...temps) : null,
      phAvg: phs.length ? phs.reduce((a, b) => a + b, 0) / phs.length : null,
      phMax: phs.length ? Math.max(...phs) : null,
      phMin: phs.length ? Math.min(...phs) : null,
      tdsAvg: tdss.length ? tdss.reduce((a, b) => a + b, 0) / tdss.length : null,
      levelAvg: levels.length
        ? levels.reduce((a, b) => a + b, 0) / levels.length
        : null,
    };
  }, [readings, selectedDevice?.activeSensors]);

  return (
    <PageTransition>
      {/* Header section */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-text">
            Reports & Analytics
          </h1>
          <p className="text-text-muted mt-1">
            Export telemetry ledgers and chart systemic correlation cycles.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => void handleReload()}
            className="btn-secondary text-xs h-10 px-4 flex items-center gap-2 bg-white"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loadingHistory ? "animate-spin" : ""}`}
            />
            Reload Dataset
          </button>
          <button
            disabled={!selectedDevice}
            onClick={handleCsvExport}
            className="btn-primary text-xs h-10 px-4 flex items-center gap-2"
          >
            <Download className="w-4 h-4" />
            Export CSV Log
          </button>
        </div>
      </div>

      {loading && devices.length === 0 ? (
        <div className="flex-1 flex items-center justify-center min-h-[300px]">
          <RefreshCw className="w-8 h-8 text-primary animate-spin" />
        </div>
      ) : devices.length === 0 ? (
        <div className="text-center py-20 bg-white rounded-3xl border border-border">
          <BarChart3 className="w-12 h-12 text-text-muted mx-auto mb-4" />
          <p className="text-lg font-bold text-text">Telemetry data missing</p>
          <p className="text-xs text-text-muted mt-1">
            Start devices to accumulate analytics logs.
          </p>
        </div>
      ) : (
        <div className="space-y-8">
          {/* Controls Bar: Device & Chart Selector */}
          <div className="bg-white border border-border rounded-3xl p-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex-1 max-w-sm">
              <label className="block text-[10px] font-bold text-text-muted uppercase tracking-wider mb-2">
                Analyze Device
              </label>
              <div className="relative">
                <select
                  value={effectiveDeviceId}
                  onChange={(e) => setSelectedDeviceId(e.target.value)}
                  className="w-full bg-surface border border-border px-3.5 py-2.5 rounded-xl text-xs font-bold text-text focus:outline-none focus:border-primary cursor-pointer appearance-none"
                >
                  {devices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.name || d.deviceId} ({d.deviceId})
                    </option>
                  ))}
                </select>
                <Cpu className="absolute right-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-text-muted pointer-events-none" />
              </div>
            </div>

            <div className="flex items-center gap-1.5 bg-surface p-1 rounded-xl border border-border self-start md:self-auto">
              <button
                onClick={() => setChartType("climate")}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  chartType === "climate"
                    ? "bg-white text-primary-dark shadow-xs"
                    : "text-text-muted hover:text-text"
                }`}
              >
                Water Temp & Oxygen Ratio
              </button>
              <button
                onClick={() => setChartType("nutrients")}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  chartType === "nutrients"
                    ? "bg-white text-primary-dark shadow-xs"
                    : "text-text-muted hover:text-text"
                }`}
              >
                pH Balance & Nutrient Cycles (TDS)
              </button>
            </div>
          </div>

          {/* Interactive Chart */}
          <div className="bg-white border border-border rounded-3xl p-6 shadow-xs">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-base font-bold text-text flex items-center gap-2">
                <TrendingUp className="w-5 h-5 text-primary" /> Multi-Variable
                Agronomic Correlations
              </h2>
              <span className="text-[11px] font-mono text-text-muted">
                {readings.length} samples (24h + live stream)
              </span>
            </div>

            <div className="h-[320px] w-full">
              {mounted && chartData.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={chartData}
                    margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="var(--color-border)"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="timestamp"
                      tickFormatter={(t) =>
                        new Date(t).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      }
                      tick={{ fontSize: 10, fill: "var(--color-text-muted)" }}
                      stroke="var(--color-border)"
                    />
                    <YAxis
                      yAxisId="left"
                      tick={{ fontSize: 10 }}
                      stroke="var(--color-border)"
                    />
                    <YAxis
                      yAxisId="right"
                      orientation="right"
                      tick={{ fontSize: 10 }}
                      stroke="var(--color-border)"
                    />
                    <Tooltip
                      labelFormatter={(l) => new Date(l).toLocaleString()}
                      contentStyle={{
                        background: "rgba(255, 255, 255, 0.95)",
                        border: "1px solid var(--color-border)",
                        borderRadius: "12px",
                        fontSize: "12px",
                      }}
                    />
                    <Legend
                      wrapperStyle={{ fontSize: "11px", fontWeight: 600 }}
                    />

                    {chartType === "climate" ? (
                      <>
                        <Line
                          yAxisId="left"
                          type="monotone"
                          dataKey="temperature"
                          name="Water Temp (°C)"
                          stroke="hsl(38, 92%, 50%)"
                          strokeWidth={2}
                          dot={false}
                          isAnimationActive={false}
                        />
                        <Line
                          yAxisId="right"
                          type="monotone"
                          dataKey="dissolvedOxygen"
                          name="Dissolved Oxygen (mg/L)"
                          stroke="hsl(180, 70%, 40%)"
                          strokeWidth={2}
                          dot={false}
                          isAnimationActive={false}
                        />
                      </>
                    ) : (
                      <>
                        <Line
                          yAxisId="left"
                          type="monotone"
                          dataKey="ph"
                          name="pH Balance"
                          stroke="hsl(142, 64%, 38%)"
                          strokeWidth={2}
                          dot={false}
                          isAnimationActive={false}
                        />
                        <Line
                          yAxisId="right"
                          type="monotone"
                          dataKey="tds"
                          name="Nutrients (TDS - ppm)"
                          stroke="hsl(250, 70%, 50%)"
                          strokeWidth={2}
                          dot={false}
                          isAnimationActive={false}
                        />
                      </>
                    )}
                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full flex items-center justify-center text-text-muted text-sm font-medium">
                  {loadingHistory
                    ? "Loading 24h telemetry history..."
                    : "No telemetry data recorded for this device yet."}
                </div>
              )}
            </div>
          </div>

          {/* Statistical Aggregates Grid */}
          {aggs && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
              <div className="bg-white border border-border p-5 rounded-2xl shadow-xs">
                <div className="flex items-center gap-2 text-orange-500 mb-2">
                  <Thermometer className="w-4 h-4" />
                  <span className="text-[10px] font-bold text-text-muted uppercase tracking-wider">
                    Water Temperature
                  </span>
                </div>
                <span className="block text-xl font-bold text-text">
                  {aggs.tempAvg !== null ? `Avg: ${aggs.tempAvg.toFixed(1)}°C` : "Disabled"}
                </span>
                <span className="block text-[10px] text-text-muted font-medium mt-1">
                  {aggs.tempMin !== null && aggs.tempMax !== null
                    ? `Min: ${aggs.tempMin.toFixed(1)}°C • Max: ${aggs.tempMax.toFixed(1)}°C`
                    : "Sensor disabled on node"}
                </span>
              </div>

              <div className="bg-white border border-border p-5 rounded-2xl shadow-xs">
                <div className="flex items-center gap-2 text-primary mb-2">
                  <FlaskConical className="w-4 h-4" />
                  <span className="text-[10px] font-bold text-text-muted uppercase tracking-wider">
                    pH Drift
                  </span>
                </div>
                <span className="block text-xl font-bold text-text">
                  {aggs.phAvg !== null ? `Avg: ${aggs.phAvg.toFixed(2)}` : "Disabled"}
                </span>
                <span className="block text-[10px] text-text-muted font-medium mt-1">
                  {aggs.phMin !== null && aggs.phMax !== null
                    ? `Min: ${aggs.phMin.toFixed(2)} • Max: ${aggs.phMax.toFixed(2)}`
                    : "Sensor disabled on node"}
                </span>
              </div>

              <div className="bg-white border border-border p-5 rounded-2xl shadow-xs">
                <div className="flex items-center gap-2 text-indigo-600 mb-2">
                  <Gauge className="w-4 h-4" />
                  <span className="text-[10px] font-bold text-text-muted uppercase tracking-wider">
                    Nutrients Concent.
                  </span>
                </div>
                <span className="block text-xl font-bold text-text">
                  {aggs.tdsAvg !== null ? `${Math.round(aggs.tdsAvg)} ppm` : "Disabled"}
                </span>
                <span className="block text-[10px] text-text-muted font-medium mt-1">
                  {aggs.tdsAvg !== null
                    ? "Average concentration of nutrient solids"
                    : "Sensor disabled on node"}
                </span>
              </div>

              <div className="bg-white border border-border p-5 rounded-2xl shadow-xs">
                <div className="flex items-center gap-2 text-blue-500 mb-2">
                  <Droplet className="w-4 h-4" />
                  <span className="text-[10px] font-bold text-text-muted uppercase tracking-wider">
                    Avg Reservoir Level
                  </span>
                </div>
                <span className="block text-xl font-bold text-text">
                  {aggs.levelAvg !== null ? `${Math.round(aggs.levelAvg)}%` : "Disabled"}
                </span>
                <span className="block text-[10px] text-text-muted font-medium mt-1">
                  {aggs.levelAvg !== null
                    ? "Total average fluid volume reserve"
                    : "Sensor disabled on node"}
                </span>
              </div>
            </div>
          )}

          {/* Export explanation card */}
          <div className="bg-primary-light/50 border border-primary/20 p-6 rounded-3xl text-primary-dark">
            <h3 className="font-bold text-base mb-2">
              Agri-Data Audit Ledgers
            </h3>
            <p className="text-xs leading-relaxed opacity-95">
              Downloading the CSV report exports the loaded 24-hour sensor
              telemetry window combined with any live SignalR updates received
              for the selected device node, including ISO timestamps,
              temperature, pH, TDS, dissolved oxygen, and GPIO relay states.
            </p>
          </div>
        </div>
      )}
    </PageTransition>
  );
}
