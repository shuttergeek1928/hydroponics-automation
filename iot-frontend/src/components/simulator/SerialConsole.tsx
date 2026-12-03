"use client";

import React, { useEffect, useRef, useState } from 'react';
import { Terminal, Trash2, ArrowDownToLine } from 'lucide-react';
import { SimulatorSerialLog } from '@/lib/types';

interface SerialConsoleProps {
  deviceId: string;
  logs: SimulatorSerialLog[];
  onClear: (deviceId: string) => void;
}

const LEVEL_STYLES: Record<SimulatorSerialLog['level'], string> = {
  INFO: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  CMD: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  RELAY: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  WARN: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  ERR: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
};

const LINE_TEXT_COLOR: Record<SimulatorSerialLog['level'], string> = {
  INFO: 'text-slate-200',
  CMD: 'text-violet-200',
  RELAY: 'text-emerald-200',
  WARN: 'text-amber-200',
  ERR: 'text-rose-300',
};

export default function SerialConsole({
  deviceId,
  logs,
  onClear,
}: SerialConsoleProps) {
  const [autoScroll, setAutoScroll] = useState(true);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const filteredLogs = [...logs]
    .filter((log) => log.deviceId === deviceId)
    .sort((a, b) => {
      if (a.id !== b.id) return a.id - b.id;
      return new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();
    });

  useEffect(() => {
    if (autoScroll && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [filteredLogs.length, autoScroll]);

  return (
    <div className="bg-slate-950 border border-slate-800 rounded-3xl shadow-2xl overflow-hidden flex flex-col">
      {/* Console Header */}
      <div className="px-5 py-3.5 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-xl bg-slate-950 border border-slate-800 text-emerald-400">
            <Terminal className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-black text-white font-mono">
                Serial Monitor
              </h3>
              <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[10px] font-mono font-bold">
                115200 baud
              </span>
              <span className="text-[11px] font-mono text-slate-400">
                {deviceId} · {filteredLogs.length} lines
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAutoScroll((prev) => !prev)}
            className={`px-3 py-1.5 rounded-xl text-xs font-mono font-bold border flex items-center gap-1.5 transition-all ${
              autoScroll
                ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-white'
            }`}
          >
            <ArrowDownToLine className="w-3.5 h-3.5" />
            Auto-scroll: {autoScroll ? 'ON' : 'OFF'}
          </button>

          <button
            type="button"
            onClick={() => onClear(deviceId)}
            className="px-3 py-1.5 rounded-xl text-xs font-mono font-bold bg-rose-500/10 text-rose-300 border border-rose-500/25 hover:bg-rose-500/20 flex items-center gap-1.5 transition-all"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear
          </button>
        </div>
      </div>

      {/* Monospace Log Viewport */}
      <div
        ref={scrollRef}
        className="h-64 overflow-y-auto p-4 font-mono text-xs space-y-1.5 bg-[#050811] scrollbar-thin"
      >
        {filteredLogs.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-slate-500 text-center">
            <Terminal className="w-6 h-6 mb-2 opacity-40" />
            <p className="font-bold text-slate-400">
              Waiting for virtual ESP32 UART output on {deviceId}...
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Start Auto-Stream or click &quot;Send Packet Now&quot; to emit telemetry &amp; command logs.
            </p>
          </div>
        ) : (
          filteredLogs.map((entry) => (
            <div
              key={`${entry.id}-${entry.timestamp}`}
              className="flex items-start gap-2.5 leading-relaxed hover:bg-slate-900/50 px-2 py-0.5 rounded"
            >
              <span className="text-slate-500 shrink-0 select-none">
                {new Date(entry.timestamp).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })}
              </span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-bold border shrink-0 ${
                  LEVEL_STYLES[entry.level] || LEVEL_STYLES.INFO
                }`}
              >
                {entry.level}
              </span>
              <span className={LINE_TEXT_COLOR[entry.level] || 'text-slate-200'}>
                {entry.line}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
