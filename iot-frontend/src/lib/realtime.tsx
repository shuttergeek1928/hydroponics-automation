"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  HubConnection,
  HubConnectionBuilder,
  HubConnectionState,
  LogLevel,
} from "@microsoft/signalr";
import {
  api,
  DEFAULT_SETTINGS,
  getBaseUrl,
  getSettings,
  getUseMock,
  normalizeDevice,
} from "./api";
import { mergeCommand } from "./command-state";
import type {
  AlertLog,
  AutomationSchedule,
  Device,
  DeviceCommand,
  SensorReading,
  SimulatedNodeState,
  SimulatorPinPatch,
  SimulatorSerialLog,
  SystemSettings,
} from "./types";

export type ConnectionStatus =
  | "connected"
  | "connecting"
  | "reconnecting"
  | "disconnected"
  | "mock";

export interface RealtimeContextValue {
  devices: Device[];
  alerts: AlertLog[];
  schedules: AutomationSchedule[];
  settings: SystemSettings;
  commandsQueue: DeviceCommand[];
  simulatorNodes: SimulatedNodeState[];
  serialLogs: SimulatorSerialLog[];
  connectionStatus: ConnectionStatus;
  lastEventAt: string | null;
  useMock: boolean;
  loading: boolean;
  setUseMockMode: (mock: boolean) => Promise<void>;
  refreshAll: () => Promise<void>;
  queueCommand: (
    deviceId: string,
    commandType: DeviceCommand["commandType"],
    commandValue: string
  ) => Promise<DeviceCommand>;
  pushSimulatorPins: (deviceId: string, patch: SimulatorPinPatch) => Promise<void>;
  triggerSimulatorSample: (deviceId: string) => Promise<void>;
  clearSerialLogs: (deviceId?: string) => Promise<void>;
}

const RealtimeContext = createContext<RealtimeContextValue | undefined>(undefined);

const MAX_READINGS_PER_DEVICE = 120;
const MAX_SERIAL_LOGS = 250;

function mergeReadingList(
  existing: SensorReading[],
  incoming: SensorReading
): SensorReading[] {
  const incomingId = String(incoming.id);
  const filtered = existing.filter((r) => String(r.id) !== incomingId);
  return [incoming, ...filtered].slice(0, MAX_READINGS_PER_DEVICE);
}

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const [clientReady, setClientReady] = useState(false);
  const [devices, setDevices] = useState<Device[]>([]);
  const [alerts, setAlerts] = useState<AlertLog[]>([]);
  const [schedules, setSchedules] = useState<AutomationSchedule[]>([]);
  const [settings, setSettings] = useState<SystemSettings>(DEFAULT_SETTINGS);
  const [commandsQueue, setCommandsQueue] = useState<DeviceCommand[]>([]);
  const [simulatorNodes, setSimulatorNodes] = useState<SimulatedNodeState[]>([]);
  const [serialLogs, setSerialLogs] = useState<SimulatorSerialLog[]>([]);
  const [useMock, setUseMock] = useState<boolean>(false);
  const [backendUrl, setBackendUrl] = useState<string>(DEFAULT_SETTINGS.backendUrl);
  const [connectionStatus, setConnectionStatus] =
    useState<ConnectionStatus>("connecting");
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  const useMockRef = useRef<boolean>(useMock);
  const devicesRef = useRef<Device[]>(devices);
  const connectionRef = useRef<HubConnection | null>(null);
  const refreshInFlightRef = useRef<Promise<void> | null>(null);
  const commandUpdatesDuringRefreshRef = useRef<Map<string, DeviceCommand> | null>(null);

  useEffect(() => {
    useMockRef.current = useMock;
  }, [useMock]);

  useEffect(() => {
    devicesRef.current = devices;
  }, [devices]);

  // Hydrate initial client-side settings after mount to avoid SSR hydration mismatches
  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      const localSettings = getSettings();
      const initialMock = getUseMock();
      const initialUrl = getBaseUrl();
      setSettings(localSettings);
      setUseMock(initialMock);
      setBackendUrl(initialUrl);
      setConnectionStatus(initialMock ? "mock" : "connecting");
      setClientReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Listen for settings changes dispatched by api.updateSettings()
  useEffect(() => {
    const handleSettingsChanged = (event: Event) => {
      const custom = event as CustomEvent<SystemSettings>;
      const next = custom.detail ?? getSettings();
      setSettings(next);
      setUseMock(Boolean(next.useMock));
      setBackendUrl(next.backendUrl || getBaseUrl());
      if (next.useMock) {
        setConnectionStatus("mock");
      }
    };

    window.addEventListener("hf:settings-changed", handleSettingsChanged);
    return () => {
      window.removeEventListener("hf:settings-changed", handleSettingsChanged);
    };
  }, []);

  const refreshAll = useCallback(async () => {
    if (refreshInFlightRef.current) {
      return refreshInFlightRef.current;
    }

    const run = async () => {
      const commandUpdates = new Map<string, DeviceCommand>();
      commandUpdatesDuringRefreshRef.current = commandUpdates;
      const mockMode = getUseMock();
      const [
        devicesRes,
        alertsRes,
        schedulesRes,
        settingsRes,
        commandsRes,
        simNodesRes,
        simLogsRes,
      ] = await Promise.allSettled([
        api.getDevices(),
        api.fetchAlerts(),
        api.fetchSchedules(),
        api.fetchSettings(),
        api.fetchCommandsQueue(),
        mockMode ? Promise.resolve([] as SimulatedNodeState[]) : api.getSimulatorNodes(),
        mockMode ? Promise.resolve([] as SimulatorSerialLog[]) : api.getSimulatorLogs(),
      ]);

      if (devicesRes.status === "fulfilled") {
        setDevices((prev) => devicesRes.value.map((device) => {
          const previous = prev.find((item) => item.deviceId === device.deviceId);
          let commands = device.commands.length ? device.commands : previous?.commands || [];
          for (const command of commandUpdates.values()) {
            if (command.deviceId === device.deviceId || command.deviceId === "all") {
              commands = mergeCommand(commands, command, 50, true);
            }
          }
          return { ...device, commands };
        }));
      }
      if (alertsRes.status === "fulfilled") {
        setAlerts(alertsRes.value);
      }
      if (schedulesRes.status === "fulfilled") {
        setSchedules(schedulesRes.value);
      }
      if (settingsRes.status === "fulfilled") {
        setSettings(settingsRes.value);
      }
      if (commandsRes.status === "fulfilled") {
        setCommandsQueue(() => {
          let commands = commandsRes.value;
          for (const command of commandUpdates.values()) {
            commands = mergeCommand(commands, command, 100, true);
          }
          return commands;
        });
      }
      if (simNodesRes.status === "fulfilled") {
        setSimulatorNodes(simNodesRes.value);
      }
      if (simLogsRes.status === "fulfilled") {
        setSerialLogs(simLogsRes.value);
      }

      setLoading(false);
      commandUpdatesDuringRefreshRef.current = null;
    };

    const promise = run().finally(() => {
      refreshInFlightRef.current = null;
    });
    refreshInFlightRef.current = promise;
    return promise;
  }, []);

  const refreshAllRef = useRef(refreshAll);
  useEffect(() => {
    refreshAllRef.current = refreshAll;
  }, [refreshAll]);

  // Initial load & SignalR lifecycle whenever clientReady, useMock, or backendUrl changes
  useEffect(() => {
    if (!clientReady) return;

    let cancelled = false;
    let connection: HubConnection | null = null;

    const init = async () => {
      await Promise.resolve();
      if (cancelled) return;

      setLoading(true);
      void refreshAllRef.current();

      if (useMock) {
        setConnectionStatus("mock");
        return;
      }

      setConnectionStatus("connecting");
      const hubUrl = `${backendUrl}/hubs/hydroponics`;

      connection = new HubConnectionBuilder()
        .withUrl(hubUrl)
        .withAutomaticReconnect({
          nextRetryDelayInMilliseconds: (context) =>
            [0, 1000, 2000, 5000, 10000, 30000][
              Math.min(context.previousRetryCount, 5)
            ],
        })
        .configureLogging(LogLevel.None)
        .build();

      connectionRef.current = connection;

      connection.onreconnecting(() => {
        if (!cancelled) setConnectionStatus("reconnecting");
      });

      connection.onreconnected(() => {
        if (!cancelled) {
          setConnectionStatus("connected");
          void synchronizeAfterConnect();
        }
      });

      connection.onclose(() => {
        if (!cancelled && !useMockRef.current) {
          setConnectionStatus("disconnected");
          scheduleStart();
        }
      });

      connection.on(
        "TelemetryReceived",
        (payload: SensorReading | { reading?: SensorReading }) => {
          if (cancelled || !payload) return;
          const reading = (
            "reading" in payload && payload.reading ? payload.reading : payload
          ) as SensorReading;
          if (!reading?.deviceId) return;

          const nowIso = new Date().toISOString();
          const knownDevice = devicesRef.current.some(
            (d) => d.deviceId === reading.deviceId
          );
          setLastEventAt(nowIso);

          setDevices((prev) =>
            prev.map((d) => {
              if (d.deviceId !== reading.deviceId) return d;
              return {
                ...d,
                isOnline: true,
                lastSeen: reading.timestamp || nowIso,
                activeSensors: reading.activeSensors ?? d.activeSensors,
                sensorReadings: mergeReadingList(d.sensorReadings || [], reading),
              };
            })
          );

          // Auto-registered device appeared: refresh full device list
          if (!knownDevice) {
            void refreshAllRef.current();
          }
        }
      );

      connection.on("DeviceUpdated", (payload: Partial<Device> & { deviceId: string }) => {
        if (cancelled || !payload?.deviceId) return;
        const normalized = normalizeDevice(payload);
        setLastEventAt(new Date().toISOString());

        setDevices((prev) => {
          const exists = prev.some((d) => d.deviceId === normalized.deviceId);
          if (!exists) {
            return [normalized, ...prev];
          }
          return prev.map((d) => {
            if (d.deviceId !== normalized.deviceId) return d;
            return {
              ...d,
              ...normalized,
              sensorReadings:
                normalized.sensorReadings && normalized.sensorReadings.length > 0
                  ? normalized.sensorReadings
                  : d.sensorReadings,
              commands:
                normalized.commands && normalized.commands.length > 0
                  ? normalized.commands
                  : d.commands,
            };
          });
        });
      });

      connection.on("DeviceDeleted", (payload: { deviceId?: string } | string) => {
        if (cancelled) return;
        const deletedId = typeof payload === "string" ? payload : payload?.deviceId;
        if (!deletedId) return;
        setLastEventAt(new Date().toISOString());
        setDevices((prev) => prev.filter((d) => d.deviceId !== deletedId));
        setSimulatorNodes((prev) => prev.filter((n) => n.deviceId !== deletedId));
      });

      connection.on("CommandUpdated", (cmd: DeviceCommand) => {
        if (cancelled || !cmd) return;
        commandUpdatesDuringRefreshRef.current?.set(String(cmd.id), cmd);
        setLastEventAt(new Date().toISOString());
        setCommandsQueue((prev) => mergeCommand(prev, cmd, 100, true));
        setDevices((prev) =>
          prev.map((d) => {
            if (d.deviceId !== cmd.deviceId && cmd.deviceId !== "all") return d;
            return { ...d, commands: mergeCommand(d.commands || [], cmd, 50, true) };
          })
        );
      });

      connection.on("AlertCreated", (alert: AlertLog) => {
        if (cancelled || !alert?.id) return;
        setLastEventAt(new Date().toISOString());
        setAlerts((prev) => [alert, ...prev.filter((a) => a.id !== alert.id)]);
      });

      connection.on("AlertUpdated", (alert: AlertLog) => {
        if (cancelled || !alert?.id) return;
        setLastEventAt(new Date().toISOString());
        setAlerts((prev) => {
          const exists = prev.some((a) => a.id === alert.id);
          return exists
            ? prev.map((a) => (a.id === alert.id ? alert : a))
            : [alert, ...prev];
        });
      });

      connection.on("AlertsCleared", (payload?: AlertLog[]) => {
        if (cancelled) return;
        setLastEventAt(new Date().toISOString());
        if (Array.isArray(payload)) {
          setAlerts(payload);
        } else {
          setAlerts((prev) => prev.filter((a) => !a.resolved));
        }
      });

      connection.on("SettingsUpdated", (incoming: Partial<SystemSettings>) => {
        if (cancelled || !incoming) return;
        setLastEventAt(new Date().toISOString());
        setSettings((prev) => ({
          ...prev,
          ...incoming,
          backendUrl: prev.backendUrl,
          useMock: prev.useMock,
        }));
      });

      connection.on(
        "SchedulesUpdated",
        (payload?: AutomationSchedule[] | AutomationSchedule) => {
          if (cancelled) return;
          setLastEventAt(new Date().toISOString());
          if (Array.isArray(payload)) {
            setSchedules(payload);
          } else {
            void api
              .fetchSchedules()
              .then((list) => {
                if (!cancelled) setSchedules(list);
              })
              .catch(() => {});
          }
        }
      );

      connection.on("SimulatorNodeUpdated", (node: SimulatedNodeState) => {
        if (cancelled || !node?.deviceId) return;
        setLastEventAt(new Date().toISOString());
        setSimulatorNodes((prev) => {
          const exists = prev.some((n) => n.deviceId === node.deviceId);
          return exists
            ? prev.map((n) => (n.deviceId === node.deviceId ? node : n))
            : [...prev, node];
        });
      });

      connection.on("SimulatorSerialLog", (log: SimulatorSerialLog) => {
        if (cancelled || !log) return;
        setLastEventAt(new Date().toISOString());
        setSerialLogs((prev) => {
          const deduped = prev.filter((l) => l.id !== log.id);
          const newestFirst =
            deduped.length >= 2 && deduped[0].id > deduped[1].id;
          return newestFirst
            ? [log, ...deduped].slice(0, MAX_SERIAL_LOGS)
            : [...deduped, log].slice(-MAX_SERIAL_LOGS);
        });
      });

      await startConnection();
    };

    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let startFailures = 0;
    const synchronizeAfterConnect = async () => {
      if (refreshInFlightRef.current) await refreshInFlightRef.current;
      if (!cancelled) void refreshAllRef.current();
    };
    const scheduleStart = () => {
      if (cancelled || retryTimer) return;
      const delays = [1000, 2000, 5000, 10000, 30000];
      const delay = delays[Math.min(startFailures++, delays.length - 1)];
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        void startConnection();
      }, delay);
    };
    const startConnection = async () => {
      if (
        cancelled ||
        !connection ||
        connection.state !== HubConnectionState.Disconnected
      ) {
        return;
      }
      try {
        await connection.start();
        if (!cancelled) {
          startFailures = 0;
          setConnectionStatus("connected");
          void synchronizeAfterConnect();
        }
      } catch {
        if (!cancelled) {
          setConnectionStatus("disconnected");
          scheduleStart();
        }
      }
    };

    void init();

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (connectionRef.current === connection) {
        connectionRef.current = null;
      }
      if (
        connection &&
        connection.state !== HubConnectionState.Disconnected
      ) {
        void connection.stop().catch(() => {});
      }
    };
  }, [clientReady, useMock, backendUrl]);

  // Mock mode gentle 2s telemetry tick (never hits backend)
  useEffect(() => {
    if (!clientReady || !useMock) return;

    let cancelled = false;
    const timer = setInterval(async () => {
      const current = devicesRef.current;
      const online = current.filter((d) => d.isOnline);
      if (online.length === 0) return;

      try {
        const readings = await Promise.all(
          online.map((d) => api.getLatestReading(d.deviceId))
        );
        if (cancelled || !useMockRef.current) return;

        const readingMap = new Map<string, SensorReading>();
        online.forEach((d, idx) => {
          readingMap.set(d.deviceId, readings[idx]);
        });

        setDevices((prev) =>
          prev.map((d) => {
            const latest = readingMap.get(d.deviceId);
            if (!latest) return d;
            return {
              ...d,
              lastSeen: latest.timestamp,
              sensorReadings: mergeReadingList(d.sensorReadings || [], latest),
            };
          })
        );
        setLastEventAt(new Date().toISOString());
      } catch (err) {
        console.error("Mock telemetry tick error:", err);
      }
    }, 2000);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [clientReady, useMock]);

  // Keep the dashboard usable while the live connection is unavailable.
  useEffect(() => {
    if (!clientReady || useMock ||
        (connectionStatus !== "disconnected" && connectionStatus !== "reconnecting")) return;

    const timer = setInterval(() => {
      void refreshAllRef.current();
    }, 10000);

    return () => clearInterval(timer);
  }, [clientReady, useMock, connectionStatus]);

  const queueCommand = useCallback(async (
    deviceId: string,
    commandType: DeviceCommand["commandType"],
    commandValue: string
  ) => {
    const cmd = await api.queueCommand(deviceId, commandType, commandValue);
    const updates = commandUpdatesDuringRefreshRef.current;
    if (updates && !updates.has(String(cmd.id))) updates.set(String(cmd.id), cmd);
    // A faster SignalR update may already have advanced this command.
    setCommandsQueue((prev) => mergeCommand(prev, cmd, 100, false));
    setDevices((prev) => prev.map((d) =>
      d.deviceId === cmd.deviceId || cmd.deviceId === "all"
        ? { ...d, commands: mergeCommand(d.commands || [], cmd, 50, false) }
        : d
    ));
    return cmd;
  }, []);

  const setUseMockMode = useCallback(
    async (mock: boolean) => {
      setUseMock(mock);
      setConnectionStatus(mock ? "mock" : "connecting");
      try {
        const updated = await api.updateSettings({ useMock: mock });
        setSettings(updated);
      } catch {
        // Local storage was already updated by api.updateSettings before PUT
        setSettings(getSettings());
      }
      await refreshAll();
    },
    [refreshAll]
  );

  const pushSimulatorPins = useCallback(
    async (deviceId: string, patch: SimulatorPinPatch) => {
      let updated: SimulatedNodeState | null = null;
      if (
        connectionStatus === "connected" &&
        connectionRef.current &&
        connectionRef.current.state === HubConnectionState.Connected
      ) {
        try {
          updated = await connectionRef.current.invoke<SimulatedNodeState>(
            "UpdateSimulatorPins",
            deviceId,
            patch
          );
        } catch {
          updated = await api.updateSimulatorPins(deviceId, patch);
        }
      } else {
        updated = await api.updateSimulatorPins(deviceId, patch);
      }

      if (updated) {
        setSimulatorNodes((prev) => {
          const exists = prev.some((n) => n.deviceId === updated.deviceId);
          return exists
            ? prev.map((n) => (n.deviceId === updated.deviceId ? updated : n))
            : [...prev, updated];
        });
      }
      setLastEventAt(new Date().toISOString());
    },
    [connectionStatus]
  );

  const triggerSimulatorSample = useCallback(async (deviceId: string) => {
    const updated = await api.triggerSimulatorSample(deviceId);
    setSimulatorNodes((prev) => {
      const exists = prev.some((n) => n.deviceId === updated.deviceId);
      return exists
        ? prev.map((n) => (n.deviceId === updated.deviceId ? updated : n))
        : [...prev, updated];
    });
    setLastEventAt(new Date().toISOString());
  }, []);

  const clearSerialLogs = useCallback(async (deviceId?: string) => {
    await api.clearSimulatorLogs(deviceId);
    setSerialLogs((prev) =>
      deviceId ? prev.filter((l) => l.deviceId !== deviceId) : []
    );
  }, []);

  const value = useMemo<RealtimeContextValue>(
    () => ({
      devices,
      alerts,
      schedules,
      settings,
      commandsQueue,
      simulatorNodes,
      serialLogs,
      connectionStatus,
      lastEventAt,
      useMock,
      loading,
      setUseMockMode,
      refreshAll,
      queueCommand,
      pushSimulatorPins,
      triggerSimulatorSample,
      clearSerialLogs,
    }),
    [
      devices,
      alerts,
      schedules,
      settings,
      commandsQueue,
      simulatorNodes,
      serialLogs,
      connectionStatus,
      lastEventAt,
      useMock,
      loading,
      setUseMockMode,
      refreshAll,
      queueCommand,
      pushSimulatorPins,
      triggerSimulatorSample,
      clearSerialLogs,
    ]
  );

  return (
    <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>
  );
}

export function useRealtime(): RealtimeContextValue {
  const ctx = useContext(RealtimeContext);
  if (!ctx) {
    throw new Error("useRealtime must be used within a RealtimeProvider");
  }
  return ctx;
}
