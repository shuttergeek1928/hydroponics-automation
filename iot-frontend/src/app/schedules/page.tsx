// src/app/schedules/page.tsx
"use client";

import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Clock,
  Plus,
  Droplet,
  Sun,
  FlaskConical,
  RefreshCw,
  Calendar,
  X,
  Trash2,
} from "lucide-react";
import { api } from "@/lib/api";
import { useRealtime } from "@/lib/realtime";
import { useToast } from "@/components/ui/Toast";
import PageTransition from "@/components/PageTransition";

export default function SchedulesPage() {
  const { schedules, devices, loading, refreshAll } = useRealtime();
  const { showToast } = useToast();

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // New Schedule Form States
  const [name, setName] = useState("");
  const [type, setType] = useState<"watering" | "lighting" | "nutrient">(
    "watering"
  );
  const [timeStart, setTimeStart] = useState("08:00");
  const [timeEnd, setTimeEnd] = useState("22:00");
  const [duration, setDuration] = useState("15");
  const [targetDevice, setTargetDevice] = useState("");
  const [description, setDescription] = useState("");

  const effectiveTargetDevice = targetDevice || devices[0]?.deviceId || "";

  const handleToggle = async (id: string, currentStatus: boolean) => {
    try {
      await api.toggleSchedule(id, !currentStatus);
      await refreshAll();
      showToast(
        `Schedule ${!currentStatus ? "activated" : "paused"}.`,
        "info"
      );
    } catch (err) {
      console.error(err);
      showToast("Failed to update schedule status.", "error");
    }
  };

  const handleDelete = async (id: string, ruleName: string) => {
    try {
      await api.deleteSchedule(id);
      await refreshAll();
      showToast(`Deleted schedule "${ruleName}".`, "info");
    } catch (err) {
      console.error(err);
      showToast("Failed to delete schedule.", "error");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      await api.addSchedule({
        name: name.trim(),
        type,
        timeStart,
        timeEnd: type === "lighting" ? timeEnd : undefined,
        duration:
          type !== "lighting" ? parseInt(duration, 10) || 1 : undefined,
        active: true,
        targetDevice: effectiveTargetDevice,
        description: description.trim(),
      });
      await refreshAll();
      setIsModalOpen(false);
      setName("");
      setDescription("");
      showToast("Custom automation rule created and activated!", "success");
    } catch (err) {
      console.error(err);
      showToast("Failed to create schedule rule.", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const getIcon = (schType: string) => {
    switch (schType) {
      case "watering":
        return Droplet;
      case "lighting":
        return Sun;
      case "nutrient":
        return FlaskConical;
      default:
        return Clock;
    }
  };

  const getTypeColor = (schType: string) => {
    switch (schType) {
      case "watering":
        return "bg-blue-50 text-blue-600 border-blue-100";
      case "lighting":
        return "bg-orange-50 text-orange-600 border-orange-100";
      case "nutrient":
        return "bg-emerald-50 text-emerald-600 border-emerald-100";
      default:
        return "bg-surface text-text-muted border-border";
    }
  };

  return (
    <PageTransition>
      {/* Header section */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-text">
            Automation Rules
          </h1>
          <p className="text-text-muted mt-1">
            Configure time-based schedules for lighting, feeding, and irrigation
            loops.
          </p>
        </div>
        <button
          onClick={() => setIsModalOpen(true)}
          className="btn-primary text-xs h-10 px-4 flex items-center gap-2 self-start md:self-auto shadow-md"
        >
          <Plus className="w-4 h-4" />
          Add Custom Rule
        </button>
      </div>

      {loading && schedules.length === 0 ? (
        <div className="flex-1 flex items-center justify-center min-h-[300px]">
          <RefreshCw className="w-8 h-8 text-primary animate-spin" />
        </div>
      ) : schedules.length === 0 ? (
        <div className="text-center py-20 bg-white rounded-3xl border border-border">
          <Calendar className="w-12 h-12 text-text-muted mx-auto mb-4" />
          <p className="text-lg font-bold text-text">No schedules configured</p>
          <p className="text-xs text-text-muted mt-1">
            Add a custom rule to automate watering, dosing, or lighting cycles.
          </p>
        </div>
      ) : (
        schedules.length === 0 ? (
          <div className="text-center py-20 bg-white rounded-3xl border border-border">
            <Calendar className="w-12 h-12 text-text-muted mx-auto mb-4" />
            <p className="text-lg font-bold text-text">No automation rules yet</p>
            <p className="text-xs text-text-muted mt-1">Use &quot;Add Custom Rule&quot; to schedule watering or lighting.</p>
          </div>
        ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {schedules.map((schedule) => {
            const Icon = getIcon(schedule.type);
            const targetDevName =
              devices.find((d) => d.deviceId === schedule.targetDevice)?.name ||
              schedule.targetDevice;

            return (
              <motion.div
                key={schedule.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className={`bg-white border border-border rounded-3xl p-6 shadow-xs flex flex-col justify-between relative overflow-hidden transition-all ${
                  !schedule.active ? "opacity-75 bg-surface/20" : ""
                }`}
              >
                <div>
                  <div className="flex justify-between items-start mb-4">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[9px] font-bold uppercase tracking-wider border ${getTypeColor(
                        schedule.type
                      )}`}
                    >
                      <Icon className="w-3 h-3" />
                      {schedule.type}
                    </span>

                    <div className="flex items-center gap-2">
                      {/* Premium Toggle Switch */}
                      <button
                        type="button"
                        onClick={() =>
                          void handleToggle(schedule.id, schedule.active)
                        }
                        aria-label={`Toggle ${schedule.name}`}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none cursor-pointer ${
                          schedule.active ? "bg-primary" : "bg-border"
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                            schedule.active ? "translate-x-6" : "translate-x-1"
                          }`}
                        />
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          void handleDelete(schedule.id, schedule.name)
                        }
                        title="Delete Rule"
                        aria-label={`Delete ${schedule.name}`}
                        className="p-1.5 rounded-lg text-text-muted hover:text-danger hover:bg-danger/10 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <h3 className="text-lg font-bold text-text mb-1 leading-tight">
                    {schedule.name}
                  </h3>
                  <p className="text-xs text-text-muted mb-4">
                    {schedule.description}
                  </p>

                  <div className="bg-surface border border-border/50 rounded-2xl p-4 space-y-2 mb-6">
                    <div className="flex justify-between text-xs">
                      <span className="text-text-muted font-semibold">
                        Start Time
                      </span>
                      <span className="font-bold text-text">
                        {schedule.timeStart}
                      </span>
                    </div>

                    {schedule.type === "lighting" ? (
                      <div className="flex justify-between text-xs">
                        <span className="text-text-muted font-semibold">
                          End Time
                        </span>
                        <span className="font-bold text-text">
                          {schedule.timeEnd || "--:--"}
                        </span>
                      </div>
                    ) : (
                      <div className="flex justify-between text-xs">
                        <span className="text-text-muted font-semibold">
                          Duration
                        </span>
                        <span className="font-bold text-text">
                          {schedule.duration} minutes
                        </span>
                      </div>
                    )}

                    <div className="flex justify-between text-xs border-t border-border/40 pt-2">
                      <span className="text-text-muted font-semibold">
                        Target Node
                      </span>
                      <span className="font-bold text-text truncate max-w-[140px]">
                        {targetDevName}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 text-[10px] text-text-muted font-semibold border-t border-border/40 pt-4 mt-auto">
                  <Calendar className="w-3.5 h-3.5 text-text-muted" />
                  <span>Runs daily automatically</span>
                  <button
                    onClick={() => handleDelete(schedule.id, schedule.name)}
                    aria-label={`Delete ${schedule.name}`}
                    className="ml-auto p-1.5 rounded-lg hover:bg-red-50 text-text-muted hover:text-red-600 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </motion.div>
            );
          })}
        </div>
        )
      )}

      {/* Add Custom Schedule Dialog Modal */}
      <AnimatePresence>
        {isModalOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 0.5 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsModalOpen(false)}
              className="fixed inset-0 z-40 bg-black"
            />

            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-full max-w-lg bg-white border border-border rounded-3xl p-6 z-50 shadow-2xl overflow-y-auto max-h-[90vh]"
            >
              <div className="flex justify-between items-center mb-6">
                <h3 className="text-lg font-bold text-text flex items-center gap-2">
                  <Clock className="w-5 h-5 text-primary" /> Create Custom
                  Schedule Rule
                </h3>
                <button
                  onClick={() => setIsModalOpen(false)}
                  className="p-1.5 rounded-lg border border-border hover:bg-surface text-text-muted"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-text-muted uppercase tracking-wider mb-1.5">
                    Rule Name
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Mid-Day Nutrient Flush"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full bg-surface border border-border px-3.5 py-2.5 rounded-xl text-xs focus:outline-none focus:border-primary"
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-text-muted uppercase tracking-wider mb-1.5">
                      Schedule Type
                    </label>
                    <select
                      value={type}
                      onChange={(e) =>
                        setType(
                          e.target.value as "watering" | "lighting" | "nutrient"
                        )
                      }
                      className="w-full bg-surface border border-border px-3 py-2.5 rounded-xl text-xs focus:outline-none focus:border-primary font-semibold"
                    >
                      <option value="watering">Watering Timer</option>
                      <option value="lighting">Lighting Cycle</option>
                      <option value="nutrient">Nutrient Check</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-text-muted uppercase tracking-wider mb-1.5">
                      Target Controller
                    </label>
                    <select
                      value={effectiveTargetDevice}
                      onChange={(e) => setTargetDevice(e.target.value)}
                      className="w-full bg-surface border border-border px-3 py-2.5 rounded-xl text-xs focus:outline-none focus:border-primary font-semibold"
                    >
                      {devices.map((d) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.name || d.deviceId}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-text-muted uppercase tracking-wider mb-1.5">
                      Start Time
                    </label>
                    <input
                      type="time"
                      required
                      value={timeStart}
                      onChange={(e) => setTimeStart(e.target.value)}
                      className="w-full bg-surface border border-border px-3.5 py-2 rounded-xl text-xs focus:outline-none focus:border-primary font-mono"
                    />
                  </div>

                  {type === "lighting" ? (
                    <div>
                      <label className="block text-xs font-bold text-text-muted uppercase tracking-wider mb-1.5">
                        End Time
                      </label>
                      <input
                        type="time"
                        required
                        value={timeEnd}
                        onChange={(e) => setTimeEnd(e.target.value)}
                        className="w-full bg-surface border border-border px-3.5 py-2 rounded-xl text-xs focus:outline-none focus:border-primary font-mono"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-bold text-text-muted uppercase tracking-wider mb-1.5">
                        Duration (Minutes)
                      </label>
                      <input
                        type="number"
                        min={1}
                        required
                        value={duration}
                        onChange={(e) => setDuration(e.target.value)}
                        className="w-full bg-surface border border-border px-3.5 py-2 rounded-xl text-xs focus:outline-none focus:border-primary font-mono"
                      />
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-text-muted uppercase tracking-wider mb-1.5">
                    Rule Description
                  </label>
                  <textarea
                    rows={3}
                    required
                    placeholder="Provide a detailed explanation of the schedule cycle..."
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="w-full bg-surface border border-border px-3.5 py-2 rounded-xl text-xs focus:outline-none focus:border-primary resize-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full btn-primary h-12 text-xs font-bold flex items-center justify-center gap-2 mt-4"
                >
                  {submitting ? "Saving..." : "Create and Activate Rule"}
                </button>
              </form>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </PageTransition>
  );
}
