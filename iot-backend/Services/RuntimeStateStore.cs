using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using IoTBackend.Data;
using IoTBackend.DTOs;
using IoTBackend.Models;

namespace IoTBackend.Services
{
    public interface IRuntimeStateStore
    {
        Task EnsureInitializedAsync(CancellationToken ct = default);

        // Devices
        Task<List<Device>> GetAllDevicesWithLatestAsync(CancellationToken ct = default);
        Task<Device?> GetDeviceSnapshotAsync(string deviceId, CancellationToken ct = default);
        Task<bool> DeviceExistsAsync(string deviceId, CancellationToken ct = default);
        Task<List<Device>> GetStaleOnlineHardwareDevicesAsync(DateTime cutoffUtc, CancellationToken ct = default);
        DateTime? GetLastDevicePersistUtc(string deviceId);
        void UpsertDevice(Device device, bool markPersistedNow = true);
        void RemoveDevice(string deviceId);

        // Readings (live latest + recent 50-point edge ring buffer)
        int NextEphemeralReadingId();
        void RecordLiveReading(SensorData reading);
        Task<SensorData?> GetLatestReadingAsync(string deviceId, CancellationToken ct = default);
        Task<List<SensorData>> GetRecentReadingsAsync(string deviceId, int limit = 50, CancellationToken ct = default);

        // Alerts (unresolved alerts cached for O(1) threshold & watchdog checks)
        Task<List<AlertLog>> GetOpenAlertsForDeviceAsync(string deviceId, CancellationToken ct = default);
        Task<bool> HasOpenAlertAsync(string deviceId, string sensorType, CancellationToken ct = default);
        void UpsertOpenAlert(AlertLog alert);
        void MarkAlertResolved(string alertId);

        // Settings
        Task<SystemSettings> GetSettingsAsync(CancellationToken ct = default);
        void SetSettings(SystemSettings settings);

        // Schedules (reloaded only when created, edited, or deleted)
        Task<IReadOnlyList<AutomationSchedule>> GetSchedulesAsync(CancellationToken ct = default);
        Task<IReadOnlyList<AutomationSchedule>> GetActiveSchedulesAsync(CancellationToken ct = default);
        void SetSchedules(IReadOnlyList<AutomationSchedule> schedules);
        Task<IReadOnlyList<AutomationSchedule>> ReloadSchedulesAsync(CancellationToken ct = default);

        // Active command tracking (avoids polling DeviceCommands when none are in flight)
        bool HasActiveCommands(string deviceId);
        void SetDeviceActiveCommands(string deviceId, bool hasActive);
        void ClearAllActiveCommands();

        // Stats (pure in-memory computation)
        Task<SystemStatsDto> ComputeStatsAsync(CancellationToken ct = default);
    }

    /// <summary>
    /// Thread-safe singleton in-memory cache of live operational state (devices, latest/recent
    /// sensor readings, open alerts, settings, schedules, and active command flags).
    /// Eliminates continuous background SQL polling while preserving full data durability.
    /// </summary>
    public sealed class RuntimeStateStore : IRuntimeStateStore
    {
        private const int MaxRecentReadingsPerDevice = 50;

        private sealed class DeviceEntry
        {
            public required Device Snapshot { get; set; }
            public DateTime LastPersistedUtc { get; set; }
        }

        private readonly IServiceScopeFactory _scopeFactory;
        private readonly ILogger<RuntimeStateStore> _logger;
        private readonly SemaphoreSlim _initLock = new(1, 1);
        private volatile bool _initialized;
        private int _ephemeralReadingId;

        private readonly ConcurrentDictionary<string, DeviceEntry> _devices = new(StringComparer.OrdinalIgnoreCase);
        private readonly ConcurrentDictionary<string, SensorData> _latestReadings = new(StringComparer.OrdinalIgnoreCase);
        private readonly ConcurrentDictionary<string, LinkedList<SensorData>> _recentReadings = new(StringComparer.OrdinalIgnoreCase);
        private readonly ConcurrentDictionary<string, AlertLog> _openAlerts = new(StringComparer.OrdinalIgnoreCase);
        private readonly ConcurrentDictionary<string, byte> _activeCommandDevices = new(StringComparer.OrdinalIgnoreCase);

        private volatile SystemSettings _settings = new();
        private volatile IReadOnlyList<AutomationSchedule> _schedules = Array.Empty<AutomationSchedule>();

        public RuntimeStateStore(IServiceScopeFactory scopeFactory, ILogger<RuntimeStateStore> logger)
        {
            _scopeFactory = scopeFactory;
            _logger = logger;
        }

        public async Task EnsureInitializedAsync(CancellationToken ct = default)
        {
            if (_initialized) return;

            await _initLock.WaitAsync(ct);
            try
            {
                if (_initialized) return;

                using var scope = _scopeFactory.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<IoTDbContext>();
                var now = DateTime.UtcNow;

                var devices = await db.Devices.AsNoTracking().ToListAsync(ct);
                foreach (var d in devices)
                {
                    _devices[d.DeviceId] = new DeviceEntry
                    {
                        Snapshot = CloneDevice(d),
                        LastPersistedUtc = now
                    };
                }

                if (devices.Count > 0)
                {
                    var latestPerDevice = await db.Devices
                        .AsNoTracking()
                        .Select(d => db.SensorData
                            .Where(s => s.DeviceId == d.DeviceId)
                            .OrderByDescending(s => s.Timestamp)
                            .FirstOrDefault())
                        .Where(s => s != null)
                        .ToListAsync(ct);

                    foreach (var reading in latestPerDevice)
                    {
                        if (reading == null) continue;
                        var cloned = CloneReading(reading);
                        _latestReadings[reading.DeviceId] = cloned;
                        var list = new LinkedList<SensorData>();
                        list.AddFirst(cloned);
                        _recentReadings[reading.DeviceId] = list;
                    }
                }

                var openAlerts = await db.AlertLogs
                    .AsNoTracking()
                    .Where(a => !a.Resolved)
                    .ToListAsync(ct);
                foreach (var alert in openAlerts)
                {
                    _openAlerts[alert.Id] = CloneAlert(alert);
                }

                var settings = await db.SystemSettings
                    .AsNoTracking()
                    .OrderBy(s => s.Id)
                    .FirstOrDefaultAsync(ct);
                _settings = settings != null ? CloneSettings(settings) : new SystemSettings();

                var schedules = await db.AutomationSchedules
                    .AsNoTracking()
                    .OrderBy(s => s.TimeStart)
                    .ToListAsync(ct);
                _schedules = schedules.Select(CloneSchedule).ToList();

                var activeCmdDevices = await db.DeviceCommands
                    .AsNoTracking()
                    .Where(c => c.Status == "Pending" || c.Status == "Sent")
                    .Select(c => c.DeviceId)
                    .Distinct()
                    .ToListAsync(ct);
                foreach (var devId in activeCmdDevices)
                {
                    _activeCommandDevices[devId] = 1;
                }

                _initialized = true;
                _logger.LogInformation(
                    "RuntimeStateStore warmed in memory: {Devices} device(s), {Schedules} schedule(s), {OpenAlerts} open alert(s), {ActiveCmdDevices} active-command device(s).",
                    _devices.Count,
                    _schedules.Count,
                    _openAlerts.Count,
                    _activeCommandDevices.Count);
            }
            finally
            {
                _initLock.Release();
            }
        }

        public int NextEphemeralReadingId() => Interlocked.Decrement(ref _ephemeralReadingId);

        public async Task<List<Device>> GetAllDevicesWithLatestAsync(CancellationToken ct = default)
        {
            await EnsureInitializedAsync(ct);

            return _devices.Values
                .Select(entry =>
                {
                    var copy = CloneDevice(entry.Snapshot);
                    if (_latestReadings.TryGetValue(copy.DeviceId, out var latest))
                    {
                        copy.SensorReadings = new List<SensorData> { CloneReading(latest) };
                    }
                    return copy;
                })
                .OrderBy(d => d.DeviceId, StringComparer.OrdinalIgnoreCase)
                .ToList();
        }

        public async Task<Device?> GetDeviceSnapshotAsync(string deviceId, CancellationToken ct = default)
        {
            await EnsureInitializedAsync(ct);
            return _devices.TryGetValue(deviceId.Trim(), out var entry)
                ? CloneDevice(entry.Snapshot)
                : null;
        }

        public async Task<bool> DeviceExistsAsync(string deviceId, CancellationToken ct = default)
        {
            await EnsureInitializedAsync(ct);
            return _devices.ContainsKey(deviceId.Trim());
        }

        public async Task<List<Device>> GetStaleOnlineHardwareDevicesAsync(DateTime cutoffUtc, CancellationToken ct = default)
        {
            await EnsureInitializedAsync(ct);

            var result = new List<Device>();
            foreach (var entry in _devices.Values)
            {
                var d = entry.Snapshot;
                if (d.IsOnline && !d.IsSimulated && d.LastSeen < cutoffUtc)
                {
                    result.Add(CloneDevice(d));
                }
            }
            return result;
        }

        public DateTime? GetLastDevicePersistUtc(string deviceId)
        {
            return _devices.TryGetValue(deviceId.Trim(), out var entry)
                ? entry.LastPersistedUtc
                : null;
        }

        public void UpsertDevice(Device device, bool markPersistedNow = true)
        {
            var cloned = CloneDevice(device);
            var now = DateTime.UtcNow;
            _devices.AddOrUpdate(
                cloned.DeviceId,
                _ => new DeviceEntry
                {
                    Snapshot = cloned,
                    LastPersistedUtc = markPersistedNow ? now : DateTime.MinValue
                },
                (_, existing) =>
                {
                    existing.Snapshot = cloned;
                    if (markPersistedNow)
                    {
                        existing.LastPersistedUtc = now;
                    }
                    return existing;
                });
        }

        public void RemoveDevice(string deviceId)
        {
            var normalized = deviceId.Trim();
            _devices.TryRemove(normalized, out _);
            _latestReadings.TryRemove(normalized, out _);
            _recentReadings.TryRemove(normalized, out _);
            _activeCommandDevices.TryRemove(normalized, out _);

            foreach (var kvp in _openAlerts)
            {
                if (string.Equals(kvp.Value.DeviceId, normalized, StringComparison.OrdinalIgnoreCase))
                {
                    _openAlerts.TryRemove(kvp.Key, out _);
                }
            }
        }

        public void RecordLiveReading(SensorData reading)
        {
            var cloned = CloneReading(reading);
            _latestReadings[cloned.DeviceId] = cloned;

            var list = _recentReadings.GetOrAdd(cloned.DeviceId, _ => new LinkedList<SensorData>());
            lock (list)
            {
                list.AddFirst(cloned);
                while (list.Count > MaxRecentReadingsPerDevice)
                {
                    list.RemoveLast();
                }
            }
        }

        public async Task<SensorData?> GetLatestReadingAsync(string deviceId, CancellationToken ct = default)
        {
            await EnsureInitializedAsync(ct);
            return _latestReadings.TryGetValue(deviceId.Trim(), out var latest)
                ? CloneReading(latest)
                : null;
        }

        public async Task<List<SensorData>> GetRecentReadingsAsync(string deviceId, int limit = 50, CancellationToken ct = default)
        {
            await EnsureInitializedAsync(ct);
            if (!_recentReadings.TryGetValue(deviceId.Trim(), out var list))
            {
                return new List<SensorData>();
            }

            lock (list)
            {
                return list.Take(Math.Clamp(limit, 1, MaxRecentReadingsPerDevice))
                    .Select(CloneReading)
                    .ToList();
            }
        }

        public async Task<List<AlertLog>> GetOpenAlertsForDeviceAsync(string deviceId, CancellationToken ct = default)
        {
            await EnsureInitializedAsync(ct);
            var normalized = deviceId.Trim();
            return _openAlerts.Values
                .Where(a => !a.Resolved && string.Equals(a.DeviceId, normalized, StringComparison.OrdinalIgnoreCase))
                .Select(CloneAlert)
                .ToList();
        }

        public async Task<bool> HasOpenAlertAsync(string deviceId, string sensorType, CancellationToken ct = default)
        {
            await EnsureInitializedAsync(ct);
            var normalized = deviceId.Trim();
            return _openAlerts.Values.Any(a =>
                !a.Resolved &&
                string.Equals(a.DeviceId, normalized, StringComparison.OrdinalIgnoreCase) &&
                string.Equals(a.SensorType, sensorType, StringComparison.OrdinalIgnoreCase));
        }

        public void UpsertOpenAlert(AlertLog alert)
        {
            if (alert.Resolved)
            {
                _openAlerts.TryRemove(alert.Id, out _);
                return;
            }
            _openAlerts[alert.Id] = CloneAlert(alert);
        }

        public void MarkAlertResolved(string alertId)
        {
            _openAlerts.TryRemove(alertId, out _);
        }

        public async Task<SystemSettings> GetSettingsAsync(CancellationToken ct = default)
        {
            await EnsureInitializedAsync(ct);
            return CloneSettings(_settings);
        }

        public void SetSettings(SystemSettings settings)
        {
            _settings = CloneSettings(settings);
        }

        public async Task<IReadOnlyList<AutomationSchedule>> GetSchedulesAsync(CancellationToken ct = default)
        {
            await EnsureInitializedAsync(ct);
            return _schedules.Select(CloneSchedule).ToList();
        }

        public async Task<IReadOnlyList<AutomationSchedule>> GetActiveSchedulesAsync(CancellationToken ct = default)
        {
            await EnsureInitializedAsync(ct);
            return _schedules.Where(s => s.Active).Select(CloneSchedule).ToList();
        }

        public void SetSchedules(IReadOnlyList<AutomationSchedule> schedules)
        {
            _schedules = schedules
                .OrderBy(s => s.TimeStart, StringComparer.Ordinal)
                .Select(CloneSchedule)
                .ToList();
        }

        public async Task<IReadOnlyList<AutomationSchedule>> ReloadSchedulesAsync(CancellationToken ct = default)
        {
            using var scope = _scopeFactory.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<IoTDbContext>();
            var all = await db.AutomationSchedules
                .AsNoTracking()
                .OrderBy(s => s.TimeStart)
                .ToListAsync(ct);

            var cloned = all.Select(CloneSchedule).ToList();
            _schedules = cloned;
            return cloned.Select(CloneSchedule).ToList();
        }

        public bool HasActiveCommands(string deviceId)
            => _activeCommandDevices.ContainsKey(deviceId.Trim());

        public void SetDeviceActiveCommands(string deviceId, bool hasActive)
        {
            var normalized = deviceId.Trim();
            if (hasActive)
            {
                _activeCommandDevices[normalized] = 1;
            }
            else
            {
                _activeCommandDevices.TryRemove(normalized, out _);
            }
        }

        public void ClearAllActiveCommands() => _activeCommandDevices.Clear();

        public async Task<SystemStatsDto> ComputeStatsAsync(CancellationToken ct = default)
        {
            await EnsureInitializedAsync(ct);

            var devices = _devices.Values.Select(e => e.Snapshot).ToList();
            if (devices.Count == 0)
            {
                return new SystemStatsDto();
            }

            int onlineDevices = devices.Count(d => d.IsOnline);
            int offlineDevices = devices.Count - onlineDevices;
            var knownIds = new HashSet<string>(devices.Select(d => d.DeviceId), StringComparer.OrdinalIgnoreCase);

            var settings = _settings;
            var alertDeviceSet = new HashSet<string>(
                _openAlerts.Values
                    .Where(a => !a.Resolved && knownIds.Contains(a.DeviceId))
                    .Select(a => a.DeviceId),
                StringComparer.OrdinalIgnoreCase);

            var phValues = new List<float>();
            var tdsValues = new List<float>();
            var tempValues = new List<float>();
            var doValues = new List<float>();

            foreach (var d in devices)
            {
                if (!_latestReadings.TryGetValue(d.DeviceId, out var r)) continue;

                var active = ParseActiveSensors(
                    string.IsNullOrWhiteSpace(r.ActiveSensors)
                        ? InferSensorsFromValues(r)
                        : r.ActiveSensors);

                if (active.Contains("ph"))
                {
                    phValues.Add(r.Ph);
                    if (r.Ph < settings.PhMin || r.Ph > settings.PhMax) alertDeviceSet.Add(r.DeviceId);
                }
                if (active.Contains("tds"))
                {
                    tdsValues.Add(r.Tds);
                    if (r.Tds < settings.TdsMin || r.Tds > settings.TdsMax) alertDeviceSet.Add(r.DeviceId);
                }
                if (active.Contains("temperature"))
                {
                    tempValues.Add(r.Temperature);
                    if (r.Temperature < settings.TempMin || r.Temperature > settings.TempMax) alertDeviceSet.Add(r.DeviceId);
                }
                if (active.Contains("dissolvedOxygen"))
                {
                    doValues.Add(r.DissolvedOxygen);
                    if (r.DissolvedOxygen < 5.0f) alertDeviceSet.Add(r.DeviceId);
                }
                if (active.Contains("waterLevel") && r.WaterLevel < settings.WaterLevelMin)
                {
                    alertDeviceSet.Add(r.DeviceId);
                }
                if (active.Contains("humidity") && (r.Humidity < settings.HumidityMin || r.Humidity > settings.HumidityMax))
                {
                    alertDeviceSet.Add(r.DeviceId);
                }
            }

            return new SystemStatsDto
            {
                TotalSystems = devices.Count,
                ActiveSystems = onlineDevices,
                AlertSystems = alertDeviceSet.Count,
                OnlineDevices = onlineDevices,
                OfflineDevices = offlineDevices,
                AveragePh = phValues.Count > 0 ? MathF.Round(phValues.Average(), 2) : 0f,
                AverageTds = tdsValues.Count > 0 ? MathF.Round(tdsValues.Average(), 1) : 0f,
                AverageWaterTemp = tempValues.Count > 0 ? MathF.Round(tempValues.Average(), 1) : 0f,
                AverageDissolvedOxygen = doValues.Count > 0 ? MathF.Round(doValues.Average(), 2) : 0f
            };
        }

        private static string InferSensorsFromValues(SensorData r)
        {
            if (r.Ph == 0f && r.Temperature == 0f && r.WaterLevel == 0f && r.DissolvedOxygen == 0f)
            {
                return r.Tds > 0f ? "tds" : string.Empty;
            }
            return "ph,tds,temperature,waterLevel,dissolvedOxygen,ambientTemp,humidity,moisture";
        }

        private static HashSet<string> ParseActiveSensors(string activeSensors)
        {
            return new HashSet<string>(
                activeSensors.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries),
                StringComparer.OrdinalIgnoreCase);
        }

        private static Device CloneDevice(Device d) => new()
        {
            Id = d.Id,
            DeviceId = d.DeviceId,
            Name = d.Name,
            System = d.System,
            IsOnline = d.IsOnline,
            IsSimulated = d.IsSimulated,
            IpAddress = d.IpAddress,
            MacAddress = d.MacAddress,
            FirmwareVersion = d.FirmwareVersion,
            ActiveSensors = d.ActiveSensors,
            LastSeen = d.LastSeen,
            CreatedAt = d.CreatedAt
        };

        private static SensorData CloneReading(SensorData r) => new()
        {
            Id = r.Id,
            DeviceId = r.DeviceId,
            SensorValue = r.SensorValue,
            Temperature = r.Temperature,
            Ph = r.Ph,
            Tds = r.Tds,
            WaterLevel = r.WaterLevel,
            DissolvedOxygen = r.DissolvedOxygen,
            AmbientTemp = r.AmbientTemp,
            Humidity = r.Humidity,
            LedState = r.LedState,
            PumpState = r.PumpState,
            ActiveSensors = r.ActiveSensors,
            Timestamp = r.Timestamp,
            ReceivedAt = r.ReceivedAt
        };

        private static AlertLog CloneAlert(AlertLog a) => new()
        {
            Id = a.Id,
            DeviceId = a.DeviceId,
            DeviceName = a.DeviceName,
            Severity = a.Severity,
            Message = a.Message,
            Timestamp = a.Timestamp,
            Resolved = a.Resolved,
            ResolvedAt = a.ResolvedAt,
            SensorType = a.SensorType,
            Value = a.Value
        };

        private static SystemSettings CloneSettings(SystemSettings s) => new()
        {
            Id = s.Id,
            BackendUrl = s.BackendUrl,
            UseMock = s.UseMock,
            CalibrationPhOffset = s.CalibrationPhOffset,
            CalibrationTdsFactor = s.CalibrationTdsFactor,
            PhMin = s.PhMin,
            PhMax = s.PhMax,
            TdsMin = s.TdsMin,
            TdsMax = s.TdsMax,
            TempMin = s.TempMin,
            TempMax = s.TempMax,
            WaterLevelMin = s.WaterLevelMin,
            HumidityMin = s.HumidityMin,
            HumidityMax = s.HumidityMax
        };

        private static AutomationSchedule CloneSchedule(AutomationSchedule s) => new()
        {
            Id = s.Id,
            Name = s.Name,
            Description = s.Description,
            Type = s.Type,
            TimeStart = s.TimeStart,
            TimeEnd = s.TimeEnd,
            Duration = s.Duration,
            Active = s.Active,
            TargetDevice = s.TargetDevice
        };
    }
}
