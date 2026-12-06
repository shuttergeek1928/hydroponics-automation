// src/app/sensors/page.tsx
"use client";

import React, { useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  Activity,
  FlaskConical,
  Gauge,
  Thermometer,
  Droplet,
  Waves,
  Wind,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
} from "lucide-react";
import { useRealtime } from "@/lib/realtime";
import { useToast } from "@/components/ui/Toast";
import { calculateVpd, tdsToEc } from "@/lib/agronomy";
import { isSensorEnabled } from "@/lib/utils";
import PageTransition from "@/components/PageTransition";

export default function SensorsPage() {
  const { devices, settings, loading, refreshAll, connectionStatus, lastEventAt } =
    useRealtime();
  const { showToast } = useToast();
  const [syncing, setSyncing] = useState(false);

  const onlineDevices = useMemo(
    () => devices.filter((d) => d.isOnline),
    [devices]
  );

  const avgAmbientTemp = useMemo(() => {
    const temps = onlineDevices
      .filter((d) =>
        isSensorEnabled(
          d.activeSensors ?? d.sensorReadings?.[0]?.activeSensors,
          "ambientTemp"
        )
      )
      .map((d) => d.sensorReadings?.[0]?.ambientTemp)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    return temps.length > 0
      ? temps.reduce((acc, v) => acc + v, 0) / temps.length
      : null;
  }, [onlineDevices]);

  const handleSync = async () => {
    setSyncing(true);
    try {
      await refreshAll();
      showToast("Sensor telemetry synchronized", "success");
    } catch {
      showToast("Failed to synchronize telemetry", "error");
    } finally {
      setSyncing(false);
    }
  };

  const getStatus = (type: string, val: number) => {
    switch (type) {
      case "temp":
        if (val < settings.tempMin || val > settings.tempMax) return "warning";
        return "optimal";
      case "ph":
        if (val < settings.phMin || val > settings.phMax) return "warning";
        return "optimal";
      case "tds":
        if (val < settings.tdsMin || val > settings.tdsMax) return "warning";
        return "optimal";
      case "waterLevel":
        if (val < settings.waterLevelMin) return "danger";
        return "optimal";
      case "humidity":
        if (val < settings.humidityMin || val > settings.humidityMax) return "warning";
        return "optimal";
      case "do":
        if (val < 5.0) return "warning";
        return "optimal";
      default:
        return "optimal";
    }
  };

  const formatVal = (type: string, val: number) => {
    if (type === "ph" || type === "do" || type === "temp") return val.toFixed(1);
    if (type === "tds") {
      return val > 0 && val < 100 ? val.toFixed(1) : Math.round(val);
    }
    return Math.round(val);
  };

  const metrics = useMemo(
    () => [
      {
        id: "ph",
        sensorKey: "ph",
        name: "pH Balance",
        icon: FlaskConical,
        unit: "",
        min: settings.phMin,
        max: settings.phMax,
        chartMin: 4.0,
        chartMax: 8.0,
        color: "bg-emerald-500",
        bgLight: "bg-emerald-50/50",
        borderTheme: "border-emerald-100",
        description: "Controls nutrient solubility and uptake efficiency.",
      },
      {
        id: "tds",
        sensorKey: "tds",
        name: "Total Dissolved Solids",
        icon: Gauge,
        unit: " ppm",
        min: settings.tdsMin,
        max: settings.tdsMax,
        chartMin: 0,
        chartMax: 2000,
        color: "bg-indigo-500",
        bgLight: "bg-indigo-50/50",
        borderTheme: "border-indigo-100",
        description: "Measures concentration of dissolved mineral salts.",
      },
      {
        id: "temp",
        sensorKey: "temperature",
        name: "Reservoir Temperature",
        icon: Thermometer,
        unit: "°C",
        min: settings.tempMin,
        max: settings.tempMax,
        chartMin: 10,
        chartMax: 35,
        color: "bg-orange-500",
        bgLight: "bg-orange-50/50",
        borderTheme: "border-orange-100",
        description: "Regulates root respiration rates and oxygen solubility.",
      },
      {
        id: "waterLevel",
        sensorKey: "waterLevel",
        name: "Reservoir Level",
        icon: Droplet,
        unit: "%",
        min: settings.waterLevelMin,
        max: 100,
        chartMin: 0,
        chartMax: 100,
        color: "bg-blue-500",
        bgLight: "bg-blue-50/50",
        borderTheme: "border-blue-100",
        description: "Monitors overall water supply volume.",
      },
      {
        id: "do",
        sensorKey: "dissolvedOxygen",
        name: "Dissolved Oxygen",
        icon: Waves,
        unit: " mg/L",
        min: 5.0,
        max: 8.0,
        chartMin: 0,
        chartMax: 10,
        color: "bg-cyan-500",
        bgLight: "bg-cyan-50/50",
        borderTheme: "border-cyan-100",
        description: "Critical for aerobic root health and preventing pathogens.",
      },
      {
        id: "humidity",
        sensorKey: "humidity",
        name: "Ambient Humidity",
        icon: Wind,
        unit: "%",
        min: settings.humidityMin,
        max: settings.humidityMax,
        chartMin: 20,
        chartMax: 100,
        color: "bg-teal-500",
        bgLight: "bg-teal-50/50",
        borderTheme: "border-teal-100",
        description: "Affects plant transpiration and leaf temperature.",
      },
    ],
    [settings]
  );

  return (
    <PageTransition>
      {/* Header section */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-text">
            Agricultural Sensors
          </h1>
          <p className="text-text-muted mt-1">
            Cross-system comparisons of critical cultivation parameters.
          </p>
        </div>
        <div className="flex items-center gap-3 self-start md:self-auto">
          <div className="flex items-center gap-2 rounded-xl border border-border bg-white px-3 py-2 text-xs font-semibold text-text-muted shadow-xs">
            <span
              className={`h-2 w-2 rounded-full ${
                connectionStatus === "connected"
                  ? "bg-primary animate-pulse"
                  : connectionStatus === "mock"
                  ? "bg-info animate-pulse"
                  : "bg-warning"
              }`}
            />
            <span>
              {connectionStatus === "connected"
                ? "SignalR Stream"
                : connectionStatus === "mock"
                ? "Mock Stream"
                : "Syncing"}
            </span>
            {lastEventAt && (
              <span className="font-mono text-[10px] opacity-75">
                {new Date(lastEventAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                })}
              </span>
            )}
          </div>
          <button
            onClick={handleSync}
            disabled={syncing}
            className="btn-secondary text-xs h-10 px-4 flex items-center gap-2"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading || syncing ? "animate-spin" : ""}`}
            />
            Sync Telemetry
          </button>
        </div>
      </div>

      {onlineDevices.length === 0 ? (
        <div className="text-center py-20 bg-white rounded-3xl border border-border">
          <Activity className="w-12 h-12 text-text-muted mx-auto mb-4 animate-pulse" />
          <p className="text-lg font-bold text-text">
            No active controllers online
          </p>
          <p className="text-xs text-text-muted mt-1">
            Make sure your ESP32 boards are online to fetch sensor statistics.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {metrics.map((metric) => {
            const dataPoints = onlineDevices.map((d) => {
              const latest = d.sensorReadings?.[0];
              const activeStr = d.activeSensors ?? latest?.activeSensors;
              const enabled = isSensorEnabled(activeStr, metric.sensorKey);

              let val = 0;
              if (latest && enabled) {
                if (metric.id === "temp") val = latest.temperature ?? 0;
                else if (metric.id === "ph") val = latest.ph ?? 0;
                else if (metric.id === "tds") val = latest.tds ?? 0;
                else if (metric.id === "waterLevel") val = latest.waterLevel ?? 0;
                else if (metric.id === "do") val = latest.dissolvedOxygen ?? 0;
                else if (metric.id === "humidity") val = latest.humidity ?? 0;
              }

              return {
                deviceName: d.name,
                system: d.system || "NFT",
                deviceId: d.deviceId,
                enabled,
                value: val,
                status: enabled ? getStatus(metric.id, val) : ("disabled" as const),
              };
            });

            const enabledPoints = dataPoints.filter((dp) => dp.enabled);
            const averageVal =
              enabledPoints.length > 0
                ? enabledPoints.reduce((acc, curr) => acc + curr.value, 0) /
                  enabledPoints.length
                : null;
            const hasWarnings = enabledPoints.some(
              (dp) => dp.status !== "optimal"
            );
            const IconComponent = metric.icon;

            return (
              <motion.div
                key={metric.id}
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                className="bg-white border border-border rounded-3xl p-6 shadow-xs flex flex-col justify-between"
              >
                <div>
                  {/* Title & Target Banner */}
                  <div className="flex items-start justify-between gap-3 mb-4">
                    <div className="flex items-center gap-3">
                      <div
                        className={`p-3 rounded-2xl ${metric.bgLight} border ${metric.borderTheme} text-text`}
                      >
                        <IconComponent className="w-5 h-5" />
                      </div>
                      <div>
                        <h3 className="font-bold text-lg text-text leading-tight">
                          {metric.name}
                        </h3>
                        <span className="text-[10px] text-text-muted font-medium mt-0.5 block">
                          {metric.description}
                        </span>
                      </div>
                    </div>

                    <div className="text-right">
                      <span className="block text-[9px] font-bold text-text-muted uppercase tracking-wider">
                        Ideal Range
                      </span>
                      <span className="inline-block bg-surface px-2.5 py-1 rounded-xl text-xs font-bold text-primary border border-border mt-1">
                        {metric.min} - {metric.max}
                        {metric.unit}
                      </span>
                    </div>
                  </div>

                  {/* Summary Metric and average bar */}
                  <div className="bg-surface border border-border/60 p-4 rounded-2xl mb-6">
                    <div className="flex justify-between items-baseline mb-2">
                      <div>
                        <span className="text-xs font-bold text-text-muted uppercase tracking-wider block">
                          Average Level
                        </span>
                        {metric.id === "tds" && averageVal !== null && (
                          <span className="text-[11px] font-mono font-bold text-indigo-600 mt-0.5 block">
                            EC: {tdsToEc(averageVal).toFixed(2)} mS/cm
                          </span>
                        )}
                        {metric.id === "humidity" &&
                          averageVal !== null &&
                          avgAmbientTemp !== null && (() => {
                            const vpd = calculateVpd(avgAmbientTemp, averageVal);
                            return (
                              <span
                                className={`text-[11px] font-mono font-bold mt-0.5 block ${
                                  vpd.status === "optimal"
                                    ? "text-emerald-600"
                                    : vpd.status === "warning"
                                    ? "text-amber-600"
                                    : "text-rose-600"
                                }`}
                              >
                                Leaf-to-Air VPD: {vpd.vpdKpa.toFixed(2)} kPa ({vpd.zoneLabel})
                              </span>
                            );
                          })()}
                      </div>
                      <span className="text-2xl font-extrabold text-text">
                        {averageVal !== null
                          ? `${formatVal(metric.id, averageVal)}${metric.unit}`
                          : "--"}
                      </span>
                    </div>
                    {/* Visual Meter Bar */}
                    <div className="w-full bg-border h-2.5 rounded-full overflow-hidden relative">
                      <div
                        className="absolute top-0 bottom-0 bg-primary/20 border-x border-primary/10"
                        style={{
                          left: `${Math.max(
                            0,
                            Math.min(
                              100,
                              ((metric.min - metric.chartMin) /
                                (metric.chartMax - metric.chartMin)) *
                                100
                            )
                          )}%`,
                          width: `${Math.max(
                            0,
                            Math.min(
                              100,
                              ((metric.max - metric.min) /
                                (metric.chartMax - metric.chartMin)) *
                                100
                            )
                          )}%`,
                        }}
                      />
                      {averageVal !== null && (
                        <div
                          className={`absolute top-0 bottom-0 rounded-full transition-all ${metric.color}`}
                          style={{
                            width: `${Math.max(
                              0,
                              Math.min(
                                100,
                                ((averageVal - metric.chartMin) /
                                  (metric.chartMax - metric.chartMin)) *
                                  100
                              )
                            )}%`,
                          }}
                        />
                      )}
                    </div>
                    <div className="flex justify-between text-[9px] font-bold text-text-muted mt-1.5 uppercase">
                      <span>Min: {metric.chartMin}</span>
                      <span>Max: {metric.chartMax}</span>
                    </div>
                  </div>

                  {/* Device List Comparison */}
                  <h4 className="text-xs font-bold text-text-muted uppercase tracking-wider mb-3">
                    System Contrast Breakdown
                  </h4>
                  <div className="space-y-2.5">
                    {dataPoints.map((dp) => (
                      <div
                        key={dp.deviceId}
                        className="flex items-center justify-between p-3 rounded-xl bg-surface border border-border/50 hover:bg-white hover:border-border transition-colors text-xs"
                      >
                        <div>
                          <span className="font-bold text-text leading-none block">
                            {dp.deviceName}
                          </span>
                          <span className="text-[10px] text-text-muted uppercase font-semibold mt-0.5 block">
                            {dp.system}
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          {!dp.enabled ? (
                            <span className="rounded-lg border border-border bg-white px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-text-muted">
                              Disabled
                            </span>
                          ) : (
                            <>
                              <span className="font-extrabold text-text font-mono text-sm">
                                {formatVal(metric.id, dp.value)}
                                {metric.unit}
                              </span>
                              <span
                                className={`flex items-center justify-center p-1 rounded-full ${
                                  dp.status === "optimal"
                                    ? "bg-primary/10 text-primary"
                                    : dp.status === "warning"
                                    ? "bg-warning/10 text-warning"
                                    : "bg-danger/10 text-danger"
                                }`}
                              >
                                {dp.status === "optimal" ? (
                                  <CheckCircle2 className="w-4 h-4" />
                                ) : (
                                  <AlertTriangle className="w-4 h-4" />
                                )}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Status summary banner */}
                <div className="mt-6 border-t border-border/50 pt-4 flex items-center justify-between text-xs font-semibold">
                  <span className="text-text-muted">Status:</span>
                  {enabledPoints.length === 0 ? (
                    <span className="text-text-muted bg-surface px-2.5 py-1 rounded-xl border border-border">
                      Sensor Disabled on Active Nodes
                    </span>
                  ) : hasWarnings ? (
                    <span className="text-warning flex items-center gap-1.5 bg-warning/5 px-2.5 py-1 rounded-xl border border-warning/10">
                      <AlertTriangle className="w-3.5 h-3.5" /> Drift Warnings Active
                    </span>
                  ) : (
                    <span className="text-primary flex items-center gap-1.5 bg-primary-light px-2.5 py-1 rounded-xl border border-primary/20">
                      <CheckCircle2 className="w-3.5 h-3.5" /> All Reservoirs Optimal
                    </span>
                  )}
                </div>
              </motion.div>
            );
          })}
        </div>
      )}
    </PageTransition>
  );
}
