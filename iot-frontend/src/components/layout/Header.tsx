"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import clsx from "clsx";
import {
  Bell,
  Cpu,
  FlaskConical,
  HelpCircle,
  Menu,
  Radio,
  Search,
  Thermometer,
  Wifi,
  WifiOff,
  RefreshCw,
} from "lucide-react";
import { ConnectionStatus, useRealtime } from "@/lib/realtime";
import { useToast } from "@/components/ui/Toast";
import { isSensorEnabled } from "@/lib/utils";

interface HeaderProps {
  setIsMobileOpen: (open: boolean) => void;
}

interface SearchRouteItem {
  label: string;
  href: string;
  keywords: string;
}

const SEARCH_ROUTES: SearchRouteItem[] = [
  { label: "Dashboard", href: "/", keywords: "home overview metrics health" },
  { label: "Controllers & Devices", href: "/devices", keywords: "esp32 hardware nodes" },
  { label: "Circuit Diagram", href: "/circuit", keywords: "wiring breadboard gpio pins" },
  { label: "Hardware Simulator", href: "/simulator", keywords: "virtual esp32 pins serial" },
  { label: "Agricultural Sensors", href: "/sensors", keywords: "ph tds temperature humidity oxygen" },
  { label: "Manual Overrides & Controls", href: "/controls", keywords: "pump led relay queue" },
  { label: "Alerts & Warning Logs", href: "/alerts", keywords: "notifications thresholds critical" },
  { label: "Reports & Analytics", href: "/analytics", keywords: "charts csv export history" },
  { label: "Plant Growth Tracker", href: "/growth", keywords: "crops height observations" },
  { label: "Crop & CEA Recipes", href: "/recipes", keywords: "vpd ec crop stages tomato lettuce polyhouse dutch bucket" },
  { label: "Automation Schedules", href: "/schedules", keywords: "timers lighting watering" },
  { label: "System Settings", href: "/settings", keywords: "backend url mock calibration" },
];

const CONNECTION_PILL_STYLES: Record<
  ConnectionStatus,
  { label: string; badgeClass: string; icon: "wifi" | "sync" | "off" | "mock" }
> = {
  connected: {
    label: "SignalR Live",
    badgeClass: "border-primary/25 bg-primary-light/50 text-primary-dark",
    icon: "wifi",
  },
  connecting: {
    label: "Reconnecting...",
    badgeClass: "border-warning/30 bg-warning/10 text-warning",
    icon: "sync",
  },
  reconnecting: {
    label: "Reconnecting...",
    badgeClass: "border-warning/30 bg-warning/10 text-warning",
    icon: "sync",
  },
  disconnected: {
    label: "Backend Offline",
    badgeClass: "border-danger/25 bg-danger/10 text-danger",
    icon: "off",
  },
  mock: {
    label: "Mock Demo",
    badgeClass: "border-info/25 bg-info/10 text-info",
    icon: "mock",
  },
};

export default function Header({ setIsMobileOpen }: HeaderProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { showToast } = useToast();
  const {
    devices,
    alerts,
    connectionStatus,
    useMock,
    setUseMockMode,
  } = useRealtime();

  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [togglingMode, setTogglingMode] = useState(false);

  const searchContainerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const unresolvedCount = alerts.filter((a) => !a.resolved).length;

  // Live average temp & TDS across online devices
  const { avgTemp, avgTds } = useMemo(() => {
    const online = devices.filter(
      (d) => d.isOnline && d.sensorReadings && d.sensorReadings.length > 0
    );

    const temps = online
      .filter((d) =>
        isSensorEnabled(
          d.activeSensors ?? d.sensorReadings[0]?.activeSensors,
          "temperature"
        )
      )
      .map((d) => d.sensorReadings[0]?.temperature)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));

    const tdss = online
      .filter((d) =>
        isSensorEnabled(
          d.activeSensors ?? d.sensorReadings[0]?.activeSensors,
          "tds"
        )
      )
      .map((d) => d.sensorReadings[0]?.tds)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));

    return {
      avgTemp:
        temps.length > 0
          ? temps.reduce((a, b) => a + b, 0) / temps.length
          : null,
      avgTds:
        tdss.length > 0
          ? tdss.reduce((a, b) => a + b, 0) / tdss.length
          : null,
    };
  }, [devices]);

  // Ctrl+K / Cmd+K shortcut & click outside
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchOpen(true);
      } else if (e.key === "Escape") {
        setSearchOpen(false);
        searchInputRef.current?.blur();
      }
    };

    const handleClickOutside = (e: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(e.target as Node)
      ) {
        setSearchOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matchedRoutes = SEARCH_ROUTES.filter(
      (r) =>
        !q ||
        r.label.toLowerCase().includes(q) ||
        r.keywords.toLowerCase().includes(q) ||
        r.href.toLowerCase().includes(q)
    ).slice(0, 6);

    const matchedDevices = devices
      .filter(
        (d) =>
          !q ||
          (d.name || "").toLowerCase().includes(q) ||
          d.deviceId.toLowerCase().includes(q) ||
          (d.system || "").toLowerCase().includes(q)
      )
      .slice(0, 5);

    return { matchedRoutes, matchedDevices };
  }, [searchQuery, devices]);

  const handleNavigateSearch = (href: string) => {
    setSearchOpen(false);
    setSearchQuery("");
    router.push(href);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      const firstDevice = searchResults.matchedDevices[0];
      const firstRoute = searchResults.matchedRoutes[0];
      if (firstDevice && searchQuery.trim().length > 0) {
        handleNavigateSearch(`/devices/${firstDevice.deviceId}`);
      } else if (firstRoute) {
        handleNavigateSearch(firstRoute.href);
      }
    }
  };

  const handleToggleMode = async () => {
    if (togglingMode) return;
    setTogglingMode(true);
    try {
      const nextMock = !useMock;
      await setUseMockMode(nextMock);
      showToast(
        nextMock
          ? "Switched to Mock Demo Mode"
          : "Switched to Live Backend API Mode",
        "info"
      );
    } catch {
      showToast("Updated connection mode locally.", "warning");
    } finally {
      setTogglingMode(false);
    }
  };

  const generateBreadcrumbs = () => {
    const segments = pathname.split("/").filter(Boolean);
    const crumbs = [{ label: "Home", href: "/" }];

    let currentHref = "";
    segments.forEach((segment) => {
      currentHref += `/${segment}`;
      let label = segment.charAt(0).toUpperCase() + segment.slice(1);
      if (label === "Ph") label = "pH";
      if (label === "Ec") label = "EC";
      if (label === "Growth") label = "Plant Growth Tracker";
      if (label === "Recipes") label = "Crop & CEA Recipes";
      if (label === "Simulator") label = "Hardware Simulator";
      crumbs.push({ label, href: currentHref });
    });

    if (crumbs.length === 1) {
      crumbs[0].label = "Dashboard";
    }

    return crumbs;
  };

  const breadcrumbs = generateBreadcrumbs();
  const connPill = CONNECTION_PILL_STYLES[connectionStatus];

  return (
    <header className="sticky top-0 z-30 flex h-16 w-full items-center justify-between border-b border-border bg-white/80 px-4 backdrop-blur-md md:px-6">
      {/* Left: Mobile Menu & Breadcrumbs */}
      <div className="flex items-center gap-3">
        <button
          onClick={() => setIsMobileOpen(true)}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-border text-text hover:bg-primary-light hover:text-primary transition-colors lg:hidden"
          aria-label="Open Sidebar"
        >
          <Menu className="h-5 w-5" />
        </button>

        <nav className="hidden md:flex items-center gap-1.5 text-xs font-medium text-text-muted">
          {breadcrumbs.map((crumb, idx) => {
            const isLast = idx === breadcrumbs.length - 1;
            return (
              <React.Fragment key={crumb.href}>
                {idx > 0 && <span className="text-border">/</span>}
                <Link
                  href={crumb.href}
                  className={clsx(
                    "hover:text-primary transition-colors",
                    isLast ? "text-text font-semibold" : "text-text-muted"
                  )}
                >
                  {crumb.label}
                </Link>
              </React.Fragment>
            );
          })}
        </nav>
      </div>

      {/* Center: Working Search Field + Dropdown */}
      <div
        ref={searchContainerRef}
        className="relative max-w-md flex-1 px-4 hidden sm:block"
      >
        <div className="relative group">
          <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted group-focus-within:text-primary transition-colors" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onFocus={() => setSearchOpen(true)}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setSearchOpen(true);
            }}
            onKeyDown={handleSearchKeyDown}
            placeholder="Search devices, sensors, pages..."
            className="w-full rounded-xl border border-border bg-surface py-2 pl-10 pr-16 text-sm text-text outline-hidden focus:border-primary focus:bg-white focus:ring-1 focus:ring-primary/20 transition-all duration-200"
          />
          <kbd className="absolute right-3.5 top-1/2 -translate-y-1/2 inline-flex h-5 items-center gap-0.5 rounded-sm border border-border bg-white px-1.5 font-mono text-[9px] font-medium text-text-muted shadow-xs select-none">
            <span className="text-[10px]">⌘</span>K
          </kbd>
        </div>

        {searchOpen && (
          <div className="absolute left-4 right-4 top-12 z-50 rounded-2xl border border-border bg-white/95 p-2 shadow-xl backdrop-blur-md">
            {searchResults.matchedDevices.length > 0 && (
              <div className="mb-1">
                <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-text-muted">
                  Controllers
                </div>
                {searchResults.matchedDevices.map((d) => (
                  <button
                    key={d.deviceId}
                    type="button"
                    onClick={() => handleNavigateSearch(`/devices/${d.deviceId}`)}
                    className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs hover:bg-primary-light/60 transition-colors"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Cpu className="h-3.5 w-3.5 shrink-0 text-primary" />
                      <span className="font-semibold text-text truncate">
                        {d.name || d.deviceId}
                      </span>
                      <span className="text-[10px] font-mono text-text-muted">
                        ({d.deviceId})
                      </span>
                    </div>
                    <span
                      className={clsx(
                        "text-[10px] font-bold uppercase",
                        d.isOnline ? "text-primary" : "text-danger"
                      )}
                    >
                      {d.isOnline ? "Online" : "Offline"}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {searchResults.matchedRoutes.length > 0 && (
              <div>
                <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-text-muted">
                  Pages
                </div>
                {searchResults.matchedRoutes.map((route) => (
                  <button
                    key={route.href}
                    type="button"
                    onClick={() => handleNavigateSearch(route.href)}
                    className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs font-medium text-text hover:bg-primary-light/60 transition-colors"
                  >
                    <span>{route.label}</span>
                    <span className="font-mono text-[10px] text-text-muted">
                      {route.href}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {searchResults.matchedDevices.length === 0 &&
              searchResults.matchedRoutes.length === 0 && (
                <div className="px-3 py-4 text-center text-xs text-text-muted">
                  No matching devices or routes found.
                </div>
              )}
          </div>
        )}
      </div>

      {/* Right: SignalR Pill, Mode Toggle, Temp/TDS Pill, Alerts Bell */}
      <div className="flex items-center gap-2 sm:gap-3">
        {/* Live SignalR Status Pill */}
        <div
          className={clsx(
            "hidden lg:flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold",
            connPill.badgeClass
          )}
          title={`Connection status: ${connPill.label}`}
        >
          {connPill.icon === "wifi" && (
            <Wifi className="h-3.5 w-3.5 animate-pulse" />
          )}
          {connPill.icon === "sync" && (
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
          )}
          {connPill.icon === "off" && <WifiOff className="h-3.5 w-3.5" />}
          {connPill.icon === "mock" && <Radio className="h-3.5 w-3.5" />}
          <span>{connPill.label}</span>
        </div>

        {/* Clickable Live / Mock Mode Switch */}
        <button
          type="button"
          onClick={handleToggleMode}
          disabled={togglingMode}
          title="Click to switch between Live Backend and Mock Demo Mode"
          className={clsx(
            "hidden sm:flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold transition-all cursor-pointer",
            useMock
              ? "border-info/30 bg-info/10 text-info hover:bg-info/20"
              : "border-primary/30 bg-primary-light/60 text-primary-dark hover:bg-primary-light"
          )}
        >
          <span
            className={clsx(
              "h-2 w-2 rounded-full",
              useMock ? "bg-info" : "bg-primary"
            )}
          />
          <span>{useMock ? "Mock" : "Live"}</span>
        </button>

        {/* Live Avg Temp & TDS Pill */}
        <div className="hidden xl:flex items-center gap-2.5 rounded-xl border border-border bg-surface px-2.5 py-1 text-xs text-text">
          <span className="flex items-center gap-1">
            <Thermometer className="h-3.5 w-3.5 text-info" />
            <span className="font-semibold font-mono text-primary-dark">
              {avgTemp !== null ? `${avgTemp.toFixed(1)}°C` : "--"}
            </span>
          </span>
          <span className="text-border">|</span>
          <span className="flex items-center gap-1">
            <FlaskConical className="h-3.5 w-3.5 text-indigo-500" />
            <span className="font-semibold font-mono text-indigo-700">
              {avgTds !== null ? `${Math.round(avgTds)} ppm` : "--"}
            </span>
          </span>
        </div>

        {/* Alerts Bell with real unresolved count */}
        <Link
          href="/alerts"
          className="relative group flex h-9 w-9 items-center justify-center rounded-lg border border-border text-text hover:bg-primary-light hover:text-primary transition-colors"
          aria-label="View alerts"
        >
          <Bell className="h-4.5 w-4.5 text-text group-hover:scale-105 transition-transform" />
          {unresolvedCount > 0 && (
            <span className="absolute -top-1 -right-1 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-danger px-1 text-[9px] font-bold text-white shadow-xs">
              {unresolvedCount > 99 ? "99+" : unresolvedCount}
            </span>
          )}
        </Link>

        {/* Quick Help / Shortcuts */}
        <button
          type="button"
          onClick={() =>
            showToast(
              "Tip: Press Ctrl+K / ⌘K to jump to any device or page.",
              "info"
            )
          }
          className="hidden sm:flex h-9 w-9 items-center justify-center rounded-lg border border-border text-text hover:bg-primary-light hover:text-primary transition-colors"
          aria-label="Quick Tips"
        >
          <HelpCircle className="h-4.5 w-4.5" />
        </button>
      </div>
    </header>
  );
}
