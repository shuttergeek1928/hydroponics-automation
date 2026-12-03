"use client";

import React, { useMemo } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import {
  LayoutDashboard,
  Cpu,
  Gauge,
  Sliders,
  Bell,
  LineChart,
  Calendar,
  Settings,
  ChevronLeft,
  ChevronRight,
  Sprout,
  Zap,
  Radio,
  Leaf,
} from "lucide-react";
import clsx from "clsx";
import { useRealtime, ConnectionStatus } from "@/lib/realtime";
import { isSensorEnabled } from "@/lib/utils";

interface SidebarProps {
  isCollapsed: boolean;
  setIsCollapsed: (collapsed: boolean) => void;
  isMobileOpen: boolean;
  setIsMobileOpen: (open: boolean) => void;
}

const navItems = [
  { label: "Dashboard", href: "/", icon: LayoutDashboard },
  { label: "Devices", href: "/devices", icon: Cpu },
  { label: "Circuit Diagram", href: "/circuit", icon: Zap },
  { label: "Hardware Simulator", href: "/simulator", icon: Radio },
  { label: "Sensors", href: "/sensors", icon: Gauge },
  { label: "Controls", href: "/controls", icon: Sliders },
  { label: "Alerts", href: "/alerts", icon: Bell },
  { label: "Analytics", href: "/analytics", icon: LineChart },
  { label: "Plant Growth Tracker", href: "/growth", icon: Sprout },
  { label: "Crop & CEA Recipes", href: "/recipes", icon: Leaf },
  { label: "Schedules", href: "/schedules", icon: Calendar },
  { label: "Settings", href: "/settings", icon: Settings },
];

const STATUS_META: Record<
  ConnectionStatus,
  { label: string; dotClass: string; pingClass: string; textClass: string }
> = {
  connected: {
    label: "SignalR Live",
    dotClass: "bg-accent",
    pingClass: "bg-accent",
    textClass: "text-accent",
  },
  connecting: {
    label: "Connecting...",
    dotClass: "bg-warning",
    pingClass: "bg-warning",
    textClass: "text-warning",
  },
  reconnecting: {
    label: "Reconnecting...",
    dotClass: "bg-warning",
    pingClass: "bg-warning",
    textClass: "text-warning",
  },
  disconnected: {
    label: "Backend Offline",
    dotClass: "bg-danger",
    pingClass: "bg-danger",
    textClass: "text-danger",
  },
  mock: {
    label: "Mock Demo",
    dotClass: "bg-info",
    pingClass: "bg-info",
    textClass: "text-info",
  },
};

export default function Sidebar({
  isCollapsed,
  setIsCollapsed,
  isMobileOpen,
  setIsMobileOpen,
}: SidebarProps) {
  const pathname = usePathname();
  const { devices, alerts, connectionStatus } = useRealtime();

  const unresolvedAlertsCount = useMemo(
    () => alerts.filter((a) => !a.resolved).length,
    [alerts]
  );

  const { avgTdsLabel, avgPhLabel } = useMemo(() => {
    const online = devices.filter((d) => d.isOnline && d.sensorReadings?.[0]);
    const tdsValues: number[] = [];
    const phValues: number[] = [];

    for (const dev of online) {
      const latest = dev.sensorReadings[0];
      const activeStr = dev.activeSensors ?? latest.activeSensors;
      if (isSensorEnabled(activeStr, "tds") && Number.isFinite(latest.tds)) {
        tdsValues.push(latest.tds);
      }
      if (isSensorEnabled(activeStr, "ph") && Number.isFinite(latest.ph)) {
        phValues.push(latest.ph);
      }
    }

    const tdsAvg =
      tdsValues.length > 0
        ? tdsValues.reduce((sum, v) => sum + v, 0) / tdsValues.length
        : null;
    const phAvg =
      phValues.length > 0
        ? phValues.reduce((sum, v) => sum + v, 0) / phValues.length
        : null;

    return {
      avgTdsLabel:
        tdsAvg !== null
          ? `${tdsAvg > 0 && tdsAvg < 100 ? tdsAvg.toFixed(1) : Math.round(tdsAvg)} ppm`
          : "--",
      avgPhLabel: phAvg !== null ? `${phAvg.toFixed(2)} pH` : "--",
    };
  }, [devices]);

  const statusMeta = STATUS_META[connectionStatus];

  const isActive = (href: string) => {
    if (href === "/") {
      return pathname === "/";
    }
    return pathname.startsWith(href);
  };

  const sidebarVariants = {
    expanded: { width: "16rem" },
    collapsed: { width: "5rem" },
  };

  return (
    <>
      {/* Mobile Backdrop Overlay */}
      {isMobileOpen && (
        <div
          onClick={() => setIsMobileOpen(false)}
          className="fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-xs transition-opacity lg:hidden"
        />
      )}

      {/* Sidebar Container */}
      <motion.aside
        initial={false}
        animate={isCollapsed ? "collapsed" : "expanded"}
        variants={sidebarVariants}
        transition={{ type: "spring", stiffness: 220, damping: 24, mass: 0.8 }}
        className={clsx(
          "fixed top-0 bottom-0 left-0 z-50 flex flex-col border-r border-border bg-white transition-colors duration-200 lg:static",
          isMobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        )}
      >
        {/* Top Branding Section */}
        <div className="flex h-16 items-center justify-between px-4 border-b border-border">
          <Link href="/" className="flex items-center gap-2.5 overflow-hidden">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary text-white shadow-md shadow-primary/20">
              <Sprout className="h-5 w-5 animate-float" />
            </div>
            {!isCollapsed && (
              <motion.div
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={{ duration: 0.2 }}
                className="flex flex-col select-none"
              >
                <span className="text-base font-bold tracking-tight text-primary-dark">
                  HydroFlow
                </span>
                <span className="text-[10px] font-medium tracking-wider text-text-muted uppercase">
                  Agri-Automation
                </span>
              </motion.div>
            )}
          </Link>

          {/* Desktop Collapse Button */}
          <button
            onClick={() => setIsCollapsed(!isCollapsed)}
            className="hidden h-7 w-7 items-center justify-center rounded-lg border border-border bg-surface text-text-muted hover:bg-primary-light hover:text-primary-dark transition-colors duration-150 lg:flex"
            aria-label={isCollapsed ? "Expand Sidebar" : "Collapse Sidebar"}
          >
            {isCollapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronLeft className="h-4 w-4" />
            )}
          </button>
        </div>

        {/* Navigation Items */}
        <nav className="flex-1 space-y-1.5 px-3 py-4 overflow-y-auto">
          {navItems.map((item) => {
            const active = isActive(item.href);
            const badgeCount =
              item.href === "/alerts" && unresolvedAlertsCount > 0
                ? unresolvedAlertsCount
                : 0;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setIsMobileOpen(false)}
                className={clsx(
                  "group relative flex items-center gap-3.5 rounded-xl px-3.5 py-3 text-sm font-medium transition-all duration-200 outline-hidden select-none",
                  active
                    ? "text-primary-dark font-semibold"
                    : "text-text-muted hover:bg-primary-light/50 hover:text-text"
                )}
              >
                {/* Active Highlight sliding pill */}
                {active && (
                  <motion.div
                    layoutId="activeNavIndicator"
                    className="absolute inset-0 z-0 rounded-xl bg-primary-light border-l-[3px] border-primary"
                    transition={{
                      type: "spring",
                      stiffness: 300,
                      damping: 30,
                    }}
                  />
                )}

                {/* Nav Icon */}
                <span className="relative z-10 shrink-0">
                  <item.icon
                    className={clsx(
                      "h-5 w-5 transition-transform duration-200 group-hover:scale-105",
                      active
                        ? "text-primary"
                        : "text-text-muted group-hover:text-primary"
                    )}
                  />
                </span>

                {/* Nav Label */}
                {!isCollapsed && (
                  <motion.span
                    initial={{ opacity: 0, x: -5 }}
                    animate={{ opacity: 1, x: 0 }}
                    className="relative z-10 whitespace-nowrap"
                  >
                    {item.label}
                  </motion.span>
                )}

                {/* Live unresolved alert badge */}
                {badgeCount > 0 && (
                  <span
                    className={clsx(
                      "relative z-10 ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold text-white",
                      isCollapsed && "absolute -top-1.5 -right-1"
                    )}
                  >
                    {badgeCount}
                  </span>
                )}

                {/* Tooltip for collapsed mode */}
                {isCollapsed && (
                  <div className="pointer-events-none absolute left-16 z-50 rounded-md bg-slate-900 px-2 py-1 text-xs text-white opacity-0 shadow-md transition-opacity duration-200 group-hover:opacity-100 whitespace-nowrap">
                    {item.label}
                  </div>
                )}
              </Link>
            );
          })}
        </nav>

        {/* Active System Indicator */}
        <div className="px-3 py-2 border-t border-border">
          {isCollapsed ? (
            <div className="flex justify-center py-2 group relative">
              <span className="relative flex h-3.5 w-3.5">
                {connectionStatus !== "disconnected" && (
                  <span
                    className={clsx(
                      "animate-ping absolute inline-flex h-full w-full rounded-full opacity-75",
                      statusMeta.pingClass
                    )}
                  />
                )}
                <span
                  className={clsx(
                    "relative inline-flex rounded-full h-3.5 w-3.5",
                    statusMeta.dotClass
                  )}
                />
              </span>
              <div className="pointer-events-none absolute left-16 z-50 rounded-md bg-slate-900 px-2.5 py-1.5 text-xs text-white opacity-0 shadow-md transition-opacity duration-200 group-hover:opacity-100 whitespace-nowrap">
                <div className={clsx("font-semibold", statusMeta.textClass)}>
                  {statusMeta.label}
                </div>
                <div className="text-[10px] text-slate-300">
                  TDS: {avgTdsLabel} | pH: {avgPhLabel}
                </div>
              </div>
            </div>
          ) : (
            <div className="glassmorphism-card rounded-xl p-3 border border-border/80">
              <div className="flex items-center gap-2">
                <span className="relative flex h-2.5 w-2.5">
                  {connectionStatus !== "disconnected" && (
                    <span
                      className={clsx(
                        "animate-ping absolute inline-flex h-full w-full rounded-full opacity-75",
                        statusMeta.pingClass
                      )}
                    />
                  )}
                  <span
                    className={clsx(
                      "relative inline-flex rounded-full h-2.5 w-2.5",
                      statusMeta.dotClass
                    )}
                  />
                </span>
                <span className="text-xs font-semibold text-text uppercase tracking-wider">
                  {statusMeta.label}
                </span>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-1 text-[11px] font-mono text-text-muted">
                <div className="flex flex-col">
                  <span>Avg TDS</span>
                  <span className="font-semibold text-primary">
                    {avgTdsLabel}
                  </span>
                </div>
                <div className="flex flex-col">
                  <span>Avg pH</span>
                  <span className="font-semibold text-primary">
                    {avgPhLabel}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Operator Profile */}
        <div className="border-t border-border p-3">
          <div
            className={clsx(
              "flex items-center justify-between gap-3",
              isCollapsed && "justify-center"
            )}
          >
            <div className="flex items-center gap-3 overflow-hidden">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-tr from-primary to-accent font-semibold text-white text-sm shadow-inner">
                HF
              </div>

              {!isCollapsed && (
                <div className="flex flex-col min-w-0">
                  <span className="truncate text-sm font-semibold text-text">
                    HydroFlow Operator
                  </span>
                  <span className="truncate text-[10px] text-text-muted">
                    Automation Console
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
      </motion.aside>
    </>
  );
}
