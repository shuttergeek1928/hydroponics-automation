// src/app/recipes/page.tsx
"use client";

import React, { useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  Leaf,
  Wind,
  FlaskConical,
  Gauge,
  Thermometer,
  Droplet,
  Sun,
  Check,
  Sparkles,
  SlidersHorizontal,
} from "lucide-react";
import { api } from "@/lib/api";
import { useRealtime } from "@/lib/realtime";
import { useToast } from "@/components/ui/Toast";
import {
  calculateVpd,
  CROP_PROFILES,
  SYSTEM_TYPE_LABELS,
} from "@/lib/agronomy";
import type { CropProfile, CropStageRecipe, SystemType } from "@/lib/types";
import { isSensorEnabled } from "@/lib/utils";
import PageTransition from "@/components/PageTransition";

type SystemFilter = "ALL" | SystemType;

const FILTER_TABS: Array<{ id: SystemFilter; label: string }> = [
  { id: "ALL", label: "All Systems" },
  { id: "POLYHOUSE", label: "Polyhouse" },
  { id: "DUTCH_BUCKET", label: "Dutch Buckets" },
  { id: "NFT", label: "NFT" },
  { id: "DWC", label: "DWC" },
  { id: "DRIP", label: "Drip" },
  { id: "AEROPONICS", label: "Aeroponics" },
];

export default function RecipesPage() {
  const { devices, settings, refreshAll } = useRealtime();
  const { showToast } = useToast();

  const [systemFilter, setSystemFilter] = useState<SystemFilter>("ALL");
  const [selectedStages, setSelectedStages] = useState<Record<string, number>>(
    {}
  );
  const [applyingKey, setApplyingKey] = useState<string | null>(null);

  // VPD Calculator live vs manual slider state
  const [manualAirTemp, setManualAirTemp] = useState<number | null>(null);
  const [manualRh, setManualRh] = useState<number | null>(null);
  const [leafOffset, setLeafOffset] = useState<number>(-1.5);

  const liveClimate = useMemo(() => {
    const online = devices.filter((d) => d.isOnline && d.sensorReadings?.[0]);
    const temps = online
      .filter((d) =>
        isSensorEnabled(
          d.activeSensors ?? d.sensorReadings[0]?.activeSensors,
          "ambientTemp"
        )
      )
      .map((d) => d.sensorReadings[0]?.ambientTemp)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));

    const rhs = online
      .filter((d) =>
        isSensorEnabled(
          d.activeSensors ?? d.sensorReadings[0]?.activeSensors,
          "humidity"
        )
      )
      .map((d) => d.sensorReadings[0]?.humidity)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));

    return {
      airTemp:
        temps.length > 0
          ? Number(
              (temps.reduce((a, b) => a + b, 0) / temps.length).toFixed(1)
            )
          : null,
      rh:
        rhs.length > 0
          ? Math.round(rhs.reduce((a, b) => a + b, 0) / rhs.length)
          : null,
    };
  }, [devices]);

  const effectiveAirTemp = manualAirTemp ?? liveClimate.airTemp ?? 24.5;
  const effectiveRh = manualRh ?? liveClimate.rh ?? 62;
  const usingLiveClimate =
    manualAirTemp === null &&
    manualRh === null &&
    liveClimate.airTemp !== null &&
    liveClimate.rh !== null;

  const vpdResult = useMemo(
    () => calculateVpd(effectiveAirTemp, effectiveRh, leafOffset),
    [effectiveAirTemp, effectiveRh, leafOffset]
  );

  const filteredCrops = useMemo(() => {
    if (systemFilter === "ALL") return CROP_PROFILES;
    return CROP_PROFILES.filter((c) =>
      c.recommendedSystems.includes(systemFilter)
    );
  }, [systemFilter]);

  const getActiveStage = (crop: CropProfile): CropStageRecipe => {
    const idx = selectedStages[crop.id] ?? 0;
    return crop.stages[Math.min(idx, crop.stages.length - 1)] ?? crop.stages[0];
  };

  const handleApplyStage = async (
    crop: CropProfile,
    stage: CropStageRecipe
  ) => {
    const key = `${crop.id}:${stage.stage}`;
    setApplyingKey(key);
    try {
      await api.updateSettings({
        ...settings,
        phMin: stage.phMin,
        phMax: stage.phMax,
        tdsMin: stage.tdsMin,
        tdsMax: stage.tdsMax,
        tempMin: stage.tempMin,
        tempMax: stage.tempMax,
        humidityMin: stage.humidityMin,
        humidityMax: stage.humidityMax,
        waterLevelMin: stage.waterLevelMin,
      });
      await refreshAll();
      showToast(
        `Applied ${crop.name} (${stage.stage}) targets to system thresholds!`,
        "success"
      );
    } catch {
      showToast(
        "Applied locally, but backend settings sync failed.",
        "warning"
      );
    } finally {
      setApplyingKey(null);
    }
  };

  return (
    <PageTransition>
      <div className="space-y-8 pb-10">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-text flex items-center gap-3">
              <Leaf className="w-8 h-8 text-primary" />
              Crop &amp; CEA Recipes
            </h1>
            <p className="text-text-muted mt-1">
              Precision Polyhouse, Dutch Bucket, NFT, DWC, Drip &amp; Aeroponic
              fertigation profiles with 1-click threshold deployment.
            </p>
          </div>
          <div className="text-xs font-semibold bg-white border border-border px-3.5 py-2 rounded-xl shadow-xs text-text-muted">
            Active System Targets: pH {settings.phMin}–{settings.phMax} · TDS{" "}
            {settings.tdsMin}–{settings.tdsMax} ppm
          </div>
        </div>

        {/* Interactive Polyhouse VPD Calculator Widget */}
        <div className="bg-white border border-border rounded-3xl p-6 shadow-xs">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-5 border-b border-border/60 pb-4">
            <div className="flex items-center gap-3">
              <div
                className={`p-3 rounded-2xl border ${
                  vpdResult.status === "optimal"
                    ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                    : vpdResult.status === "warning"
                    ? "bg-amber-50 border-amber-200 text-amber-700"
                    : "bg-rose-50 border-rose-200 text-rose-700"
                }`}
              >
                <Wind className="w-6 h-6" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-bold text-text">
                    Interactive Leaf-to-Air VPD Calculator
                  </h2>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                      usingLiveClimate
                        ? "bg-primary-light text-primary-dark border-primary/20"
                        : "bg-surface text-text-muted border-border"
                    }`}
                  >
                    {usingLiveClimate
                      ? "Live Telemetry Source"
                      : "Manual Simulation Sliders"}
                  </span>
                </div>
                <p className="text-xs text-text-muted mt-0.5">
                  Magnus-Tetens Vapor Pressure Deficit model for polyhouse
                  transpiration and Blossom-End Rot / Botrytis control.
                </p>
              </div>
            </div>

            {(manualAirTemp !== null || manualRh !== null) && (
              <button
                type="button"
                onClick={() => {
                  setManualAirTemp(null);
                  setManualRh(null);
                }}
                className="btn-secondary text-xs h-9 px-3.5 self-start lg:self-auto"
              >
                Reset to Live Telemetry
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            {/* Sliders */}
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="bg-surface border border-border/70 rounded-2xl p-4">
                <div className="flex justify-between text-xs font-bold text-text mb-2">
                  <span>Air Temp</span>
                  <span className="font-mono text-primary-dark">
                    {effectiveAirTemp.toFixed(1)}°C
                  </span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={42}
                  step={0.5}
                  value={effectiveAirTemp}
                  onChange={(e) => setManualAirTemp(Number(e.target.value))}
                  className="w-full accent-emerald-600 cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-text-muted mt-1 font-mono">
                  <span>10°C</span>
                  <span>42°C</span>
                </div>
              </div>

              <div className="bg-surface border border-border/70 rounded-2xl p-4">
                <div className="flex justify-between text-xs font-bold text-text mb-2">
                  <span>Rel. Humidity</span>
                  <span className="font-mono text-teal-700">{effectiveRh}%</span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={98}
                  step={1}
                  value={effectiveRh}
                  onChange={(e) => setManualRh(Number(e.target.value))}
                  className="w-full accent-teal-600 cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-text-muted mt-1 font-mono">
                  <span>20%</span>
                  <span>98%</span>
                </div>
              </div>

              <div className="bg-surface border border-border/70 rounded-2xl p-4">
                <div className="flex justify-between text-xs font-bold text-text mb-2">
                  <span>Leaf Offset</span>
                  <span className="font-mono text-indigo-700">
                    {leafOffset.toFixed(1)}°C
                  </span>
                </div>
                <input
                  type="range"
                  min={-3.5}
                  max={1.0}
                  step={0.5}
                  value={leafOffset}
                  onChange={(e) => setLeafOffset(Number(e.target.value))}
                  className="w-full accent-indigo-600 cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-text-muted mt-1 font-mono">
                  <span>-3.5°C</span>
                  <span>+1.0°C</span>
                </div>
              </div>
            </div>

            {/* VPD Readout */}
            <div
              className={`lg:col-span-5 rounded-2xl p-5 border ${
                vpdResult.status === "optimal"
                  ? "bg-emerald-50/70 border-emerald-200"
                  : vpdResult.status === "warning"
                  ? "bg-amber-50/70 border-amber-200"
                  : "bg-rose-50/70 border-rose-200"
              }`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-text-muted block">
                    Leaf-to-Air VPD
                  </span>
                  <span className="text-3xl font-extrabold font-mono text-text">
                    {vpdResult.vpdKpa.toFixed(2)}{" "}
                    <span className="text-sm font-semibold text-text-muted">
                      kPa
                    </span>
                  </span>
                </div>
                <div className="text-right">
                  <span
                    className={`inline-block px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider ${
                      vpdResult.status === "optimal"
                        ? "bg-emerald-600 text-white"
                        : vpdResult.status === "warning"
                        ? "bg-amber-500 text-white"
                        : "bg-rose-600 text-white"
                    }`}
                  >
                    {vpdResult.zoneLabel}
                  </span>
                  <span className="block text-[10px] font-mono text-text-muted mt-1">
                    Air VPD: {vpdResult.airVpdKpa.toFixed(2)} kPa · SVP:{" "}
                    {vpdResult.svpKpa.toFixed(2)} kPa
                  </span>
                </div>
              </div>
              <p className="text-xs text-text mt-3 leading-relaxed">
                {vpdResult.recommendation}
              </p>
            </div>
          </div>
        </div>

        {/* System Filter Tabs */}
        <div className="flex flex-wrap items-center gap-2 bg-white border border-border rounded-2xl p-2 shadow-xs">
          {FILTER_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSystemFilter(tab.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                systemFilter === tab.id
                  ? "bg-primary text-white shadow-xs"
                  : "text-text-muted hover:text-text hover:bg-surface"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Crop Cards Grid */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          {filteredCrops.map((crop) => {
            const stage = getActiveStage(crop);
            const activeStageIdx =
              selectedStages[crop.id] ?? 0;
            const applyKey = `${crop.id}:${stage.stage}`;
            const isApplying = applyingKey === applyKey;

            return (
              <motion.div
                key={crop.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="bg-white border border-border rounded-3xl p-6 shadow-xs flex flex-col justify-between space-y-5"
              >
                <div>
                  {/* Card Header */}
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-3">
                    <div>
                      <span className="inline-block text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-primary-light text-primary-dark border border-primary/20 mb-2">
                        {crop.category}
                      </span>
                      <h3 className="text-xl font-bold text-text">
                        {crop.name}
                      </h3>
                      <p className="text-xs text-text-muted font-medium">
                        {crop.cultivarExample}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-1.5 sm:justify-end">
                      {crop.recommendedSystems.map((sys) => (
                        <span
                          key={sys}
                          title={SYSTEM_TYPE_LABELS[sys]}
                          className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-surface border border-border text-text-muted"
                        >
                          {sys}
                        </span>
                      ))}
                    </div>
                  </div>

                  <p className="text-xs text-text-muted leading-relaxed mb-4">
                    {crop.description}
                  </p>

                  {/* Stage Selector Tabs */}
                  <div className="flex flex-wrap gap-1.5 bg-surface p-1 rounded-xl border border-border mb-5">
                    {crop.stages.map((s, idx) => (
                      <button
                        key={s.stage}
                        type="button"
                        onClick={() =>
                          setSelectedStages((prev) => ({
                            ...prev,
                            [crop.id]: idx,
                          }))
                        }
                        className={`flex-1 min-w-[85px] px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                          activeStageIdx === idx
                            ? "bg-white text-primary-dark shadow-xs"
                            : "text-text-muted hover:text-text"
                        }`}
                      >
                        {s.stage}
                      </button>
                    ))}
                  </div>

                  {/* Scientific Parameter Matrix */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-4">
                    <div className="bg-surface/70 border border-border/70 p-3 rounded-2xl">
                      <span className="flex items-center gap-1 text-[10px] font-bold text-text-muted uppercase">
                        <Gauge className="w-3 h-3 text-indigo-600" /> EC Target
                      </span>
                      <span className="text-sm font-extrabold font-mono text-text mt-1 block">
                        {stage.ecMin.toFixed(1)}–{stage.ecMax.toFixed(1)} mS/cm
                      </span>
                      <span className="text-[10px] font-mono text-text-muted">
                        {stage.tdsMin}–{stage.tdsMax} ppm TDS
                      </span>
                    </div>

                    <div className="bg-surface/70 border border-border/70 p-3 rounded-2xl">
                      <span className="flex items-center gap-1 text-[10px] font-bold text-text-muted uppercase">
                        <FlaskConical className="w-3 h-3 text-emerald-600" /> pH
                        Range
                      </span>
                      <span className="text-sm font-extrabold font-mono text-text mt-1 block">
                        {stage.phMin.toFixed(1)}–{stage.phMax.toFixed(1)}
                      </span>
                      <span className="text-[10px] font-mono text-text-muted">
                        Level ≥ {stage.waterLevelMin}%
                      </span>
                    </div>

                    <div className="bg-surface/70 border border-border/70 p-3 rounded-2xl">
                      <span className="flex items-center gap-1 text-[10px] font-bold text-text-muted uppercase">
                        <Wind className="w-3 h-3 text-teal-600" /> Target VPD
                      </span>
                      <span className="text-sm font-extrabold font-mono text-text mt-1 block">
                        {stage.vpdMin.toFixed(2)}–{stage.vpdMax.toFixed(2)} kPa
                      </span>
                      <span className="text-[10px] font-mono text-text-muted">
                        RH: {stage.humidityMin}–{stage.humidityMax}%
                      </span>
                    </div>

                    <div className="bg-surface/70 border border-border/70 p-3 rounded-2xl">
                      <span className="flex items-center gap-1 text-[10px] font-bold text-text-muted uppercase">
                        <Droplet className="w-3 h-3 text-orange-500" /> Water
                        Temp
                      </span>
                      <span className="text-sm font-extrabold font-mono text-text mt-1 block">
                        {stage.tempMin.toFixed(1)}–{stage.tempMax.toFixed(1)}°C
                      </span>
                    </div>

                    <div className="bg-surface/70 border border-border/70 p-3 rounded-2xl">
                      <span className="flex items-center gap-1 text-[10px] font-bold text-text-muted uppercase">
                        <Thermometer className="w-3 h-3 text-rose-500" /> Air
                        Day / Night
                      </span>
                      <span className="text-xs font-extrabold font-mono text-text mt-1 block">
                        {stage.dayAirTempC} / {stage.nightAirTempC}
                      </span>
                    </div>

                    <div className="bg-surface/70 border border-border/70 p-3 rounded-2xl">
                      <span className="flex items-center gap-1 text-[10px] font-bold text-text-muted uppercase">
                        <Sun className="w-3 h-3 text-amber-500" /> DLI Target
                      </span>
                      <span className="text-xs font-extrabold font-mono text-text mt-1 block">
                        {stage.dliRange}
                      </span>
                    </div>
                  </div>

                  {/* Fertigation & Climate Strategy Notes */}
                  <div className="space-y-2.5 text-xs">
                    <div className="p-3 rounded-2xl bg-indigo-50/60 border border-indigo-100">
                      <span className="font-bold text-indigo-900 block mb-0.5 text-[11px] uppercase tracking-wider">
                        Fertigation P1/P2/P3 &amp; Runoff Strategy
                      </span>
                      <p className="text-indigo-950/90 leading-relaxed">
                        {stage.fertigationStrategy}
                      </p>
                    </div>
                    <div className="p-3 rounded-2xl bg-emerald-50/60 border border-emerald-100">
                      <span className="font-bold text-emerald-900 block mb-0.5 text-[11px] uppercase tracking-wider">
                        Polyhouse Climate Notes
                      </span>
                      <p className="text-emerald-950/90 leading-relaxed">
                        {stage.polyhouseClimateNotes}
                      </p>
                    </div>
                  </div>
                </div>

                {/* One-Click Apply Button */}
                <button
                  type="button"
                  disabled={isApplying}
                  onClick={() => void handleApplyStage(crop, stage)}
                  className="w-full btn-primary h-11 text-xs font-bold flex items-center justify-center gap-2 mt-2"
                >
                  {isApplying ? (
                    <>
                      <Sparkles className="w-4 h-4 animate-spin" />
                      Applying Stage Targets...
                    </>
                  ) : (
                    <>
                      <SlidersHorizontal className="w-4 h-4" />
                      Apply {stage.stage} Targets to System
                      <Check className="w-3.5 h-3.5 opacity-80" />
                    </>
                  )}
                </button>
              </motion.div>
            );
          })}
        </div>
      </div>
    </PageTransition>
  );
}
