using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using IoTBackend.Data;
using IoTBackend.DTOs;
using IoTBackend.Models;

namespace IoTBackend.Services
{
    public interface IDeviceService
    {
        Task<Device> EnsureDeviceExistsAsync(
            string deviceId,
            bool markOnline = true,
            string? deviceName = null,
            string? systemType = null,
            CancellationToken ct = default);
        Task RecordHeartbeatAsync(string deviceId, string? callerIp = null, CancellationToken ct = default);
        Task SetDeviceOfflineAsync(string deviceId, CancellationToken ct = default);
        Task<List<DeviceCommand>> RecordSensorDataAsync(
            SensorDataDto dto,
            string? callerIp = null,
            bool isSimulated = false,
            CancellationToken ct = default);
        Task<List<DeviceCommand>> GetPendingCommandsAsync(string deviceId, CancellationToken ct = default);
        Task<bool> ConfirmCommandAsync(CommandConfirmationDto dto, CancellationToken ct = default);
        Task<List<Device>> GetAllDevicesAsync(CancellationToken ct = default);
        Task<Device?> GetDeviceByIdAsync(string deviceId, CancellationToken ct = default);
        Task<List<DeviceCommand>> GetDeviceCommandsAsync(string deviceId, int limit = 50, CancellationToken ct = default);
        Task<Device?> UpdateDeviceAsync(string deviceId, UpdateDeviceDto dto, CancellationToken ct = default);
        Task<bool> DeleteDeviceAsync(string deviceId, CancellationToken ct = default);
        Task<List<DeviceCommand>> QueueCommandAsync(string deviceId, CreateCommandDto dto, CancellationToken ct = default);
        Task<SystemStatsDto> ComputeStatsAsync(CancellationToken ct = default);
    }

    public class DeviceService : IDeviceService
    {
        private static readonly TimeSpan DeviceHeartbeatPersistInterval = TimeSpan.FromSeconds(60);
        private static readonly ConcurrentDictionary<int, (DateTime LastSentAt, int Attempts)> CommandDeliveryTracker = new();
        private static readonly SemaphoreSlim CommandClaimLock = new(1, 1);
        private static readonly HashSet<int> SafeOutputGpios = new() { 2, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27 };

        private readonly IoTDbContext _context;
        private readonly IRuntimeStateStore _stateStore;
        private readonly ITelemetryRollupService _telemetryRollup;
        private readonly IRealtimeBroadcaster _broadcaster;
        private readonly IHardwareSimulatorService _simulator;
        private readonly IDeviceChannel _channel;
        private readonly ILogger<DeviceService> _logger;

        public DeviceService(
            IoTDbContext context,
            IRuntimeStateStore stateStore,
            ITelemetryRollupService telemetryRollup,
            IRealtimeBroadcaster broadcaster,
            IHardwareSimulatorService simulator,
            IDeviceChannel channel,
            ILogger<DeviceService> logger)
        {
            _context = context;
            _stateStore = stateStore;
            _telemetryRollup = telemetryRollup;
            _broadcaster = broadcaster;
            _simulator = simulator;
            _channel = channel;
            _logger = logger;
        }

        public async Task<Device> EnsureDeviceExistsAsync(
            string deviceId,
            bool markOnline = true,
            string? deviceName = null,
            string? systemType = null,
            CancellationToken ct = default)
        {
            var normalizedId = deviceId.Trim();
            var now = DateTime.UtcNow;

            var cached = await _stateStore.GetDeviceSnapshotAsync(normalizedId, ct);
            if (cached != null)
            {
                if (!markOnline)
                {
                    return cached;
                }

                bool wasOnline = cached.IsOnline;
                var lastPersist = _stateStore.GetLastDevicePersistUtc(normalizedId) ?? DateTime.MinValue;
                bool shouldPersist = !wasOnline || (now - lastPersist) >= DeviceHeartbeatPersistInterval;

                cached.IsOnline = true;
                cached.LastSeen = now;

                if (shouldPersist)
                {
                    await _context.Devices
                        .Where(d => d.DeviceId == normalizedId)
                        .ExecuteUpdateAsync(s => s
                            .SetProperty(d => d.IsOnline, true)
                            .SetProperty(d => d.LastSeen, now), ct);
                }

                _stateStore.UpsertDevice(cached, markPersistedNow: shouldPersist);
                return cached;
            }

            var device = await _context.Devices.FirstOrDefaultAsync(d => d.DeviceId == normalizedId, ct);
            if (device == null)
            {
                var trimmedName = !string.IsNullOrWhiteSpace(deviceName)
                    ? deviceName.Trim()
                    : $"Auto-registered {normalizedId}";
                if (trimmedName.Length > 200) trimmedName = trimmedName[..200];

                var trimmedSys = !string.IsNullOrWhiteSpace(systemType)
                    ? systemType.Trim().ToUpperInvariant()
                    : "NFT";
                if (trimmedSys.Length > 64) trimmedSys = trimmedSys[..64];

                device = new Device
                {
                    DeviceId = normalizedId,
                    Name = trimmedName,
                    System = trimmedSys,
                    CreatedAt = now,
                    IsOnline = markOnline,
                    LastSeen = now
                };
                _context.Devices.Add(device);

                try
                {
                    await _context.SaveChangesAsync(ct);
                }
                catch (DbUpdateException)
                {
                    // Handle concurrent auto-registration race safely
                    _context.Entry(device).State = EntityState.Detached;
                    device = await _context.Devices.FirstAsync(d => d.DeviceId == normalizedId, ct);
                    if (markOnline)
                    {
                        device.IsOnline = true;
                        device.LastSeen = now;
                        await _context.SaveChangesAsync(ct);
                    }
                }
            }
            else if (markOnline)
            {
                device.IsOnline = true;
                device.LastSeen = now;
                await _context.SaveChangesAsync(ct);
            }

            _stateStore.UpsertDevice(device, markPersistedNow: true);
            return device;
        }

        public async Task RecordHeartbeatAsync(string deviceId, string? callerIp = null, CancellationToken ct = default)
        {
            var normalizedId = deviceId.Trim();
            if (string.IsNullOrEmpty(normalizedId)) return;

            var now = DateTime.UtcNow;
            var device = await _stateStore.GetDeviceSnapshotAsync(normalizedId, ct);
            if (device == null)
            {
                device = await EnsureDeviceExistsAsync(normalizedId, markOnline: true, ct: ct);
                await _broadcaster.BroadcastDeviceUpdatedAsync(device, ct);
                if (_broadcaster.HasConnectedClients)
                {
                    await _broadcaster.BroadcastStatsUpdatedAsync(await _stateStore.ComputeStatsAsync(ct), ct);
                }
                return;
            }

            bool wasOnline = device.IsOnline;
            bool ipChanged = false;
            if (!string.IsNullOrWhiteSpace(callerIp))
            {
                var trimmedIp = callerIp.Trim();
                if (!string.Equals(device.IpAddress, trimmedIp, StringComparison.Ordinal))
                {
                    device.IpAddress = trimmedIp;
                    ipChanged = true;
                }
            }

            var lastPersist = _stateStore.GetLastDevicePersistUtc(normalizedId) ?? DateTime.MinValue;
            bool shouldPersist = !wasOnline || ipChanged || (now - lastPersist) >= DeviceHeartbeatPersistInterval;

            device.IsOnline = true;
            device.LastSeen = now;

            if (shouldPersist)
            {
                await _context.Devices
                    .Where(d => d.DeviceId == normalizedId)
                    .ExecuteUpdateAsync(s => s
                        .SetProperty(d => d.IsOnline, true)
                        .SetProperty(d => d.LastSeen, now)
                        .SetProperty(d => d.IpAddress, device.IpAddress), ct);
            }

            _stateStore.UpsertDevice(device, markPersistedNow: shouldPersist);

            if (!wasOnline)
            {
                // Auto-resolve any open connection alert when device comes back online via heartbeat ping
                var openAlerts = await _stateStore.GetOpenAlertsForDeviceAsync(normalizedId, ct);
                var connAlerts = openAlerts.Where(a => a.SensorType == "connection").ToList();
                if (connAlerts.Count > 0)
                {
                    var ids = connAlerts.Select(a => a.Id).ToList();
                    await _context.AlertLogs
                        .Where(a => ids.Contains(a.Id))
                        .ExecuteUpdateAsync(s => s
                            .SetProperty(a => a.Resolved, true)
                            .SetProperty(a => a.ResolvedAt, now), ct);

                    foreach (var alert in connAlerts)
                    {
                        alert.Resolved = true;
                        alert.ResolvedAt = now;
                        _stateStore.MarkAlertResolved(alert.Id);
                        await _broadcaster.BroadcastAlertUpdatedAsync(alert, ct);
                    }
                }

                await _broadcaster.BroadcastDeviceUpdatedAsync(device, ct);
                if (_broadcaster.HasConnectedClients)
                {
                    await _broadcaster.BroadcastStatsUpdatedAsync(await _stateStore.ComputeStatsAsync(ct), ct);
                }
            }
        }

        public async Task SetDeviceOfflineAsync(string deviceId, CancellationToken ct = default)
        {
            var normalizedId = deviceId.Trim();
            var device = await _stateStore.GetDeviceSnapshotAsync(normalizedId, ct);
            if (device == null) return;

            if (device.IsOnline)
            {
                device.IsOnline = false;
                await _context.Devices
                    .Where(d => d.DeviceId == normalizedId)
                    .ExecuteUpdateAsync(s => s.SetProperty(d => d.IsOnline, false), ct);

                _stateStore.UpsertDevice(device, markPersistedNow: true);
                await _broadcaster.BroadcastDeviceUpdatedAsync(device, ct);
                var stats = await _stateStore.ComputeStatsAsync(ct);
                await _broadcaster.BroadcastStatsUpdatedAsync(stats, ct);
            }
        }

        public async Task<List<DeviceCommand>> RecordSensorDataAsync(
            SensorDataDto dto,
            string? callerIp = null,
            bool isSimulated = false,
            CancellationToken ct = default)
        {
            var telemetryStarted = Stopwatch.GetTimestamp();
            var normalizedId = dto.DeviceId.Trim();
            var now = DateTime.UtcNow;

            // 1. Read calibration & threshold settings from memory (0 SQL queries)
            var settings = await _stateStore.GetSettingsAsync(ct);

            var activeSensors = ResolveActiveSensors(dto);
            var activeSet = ParseActiveSensors(activeSensors);

            float calibratedPh = activeSet.Contains("ph")
                ? MathF.Round(Math.Clamp(dto.Ph + settings.CalibrationPhOffset, 0f, 14f), 3)
                : dto.Ph;

            float calibratedTds = activeSet.Contains("tds")
                ? MathF.Round(Math.Max(0f, dto.Tds * settings.CalibrationTdsFactor), 2)
                : dto.Tds;

            // 2. Resolve device from memory (auto-registering in SQL only if brand new)
            var device = await _stateStore.GetDeviceSnapshotAsync(normalizedId, ct);
            bool newlyRegistered = false;
            if (device == null)
            {
                device = await EnsureDeviceExistsAsync(normalizedId, markOnline: true, dto.DeviceName, dto.System, ct);
                newlyRegistered = true;
            }

            bool metadataChanged = newlyRegistered || !device.IsOnline || device.IsSimulated != isSimulated;

            if (!isSimulated && !string.IsNullOrWhiteSpace(dto.System))
            {
                var trimmedSys = dto.System.Trim().ToUpperInvariant();
                if (trimmedSys.Length > 64) trimmedSys = trimmedSys[..64];
                if (!string.Equals(device.System, trimmedSys, StringComparison.Ordinal))
                {
                    device.System = trimmedSys;
                    metadataChanged = true;
                }
            }

            if (!string.Equals(device.ActiveSensors, activeSensors, StringComparison.Ordinal))
            {
                device.ActiveSensors = activeSensors;
                metadataChanged = true;
            }

            if (!string.IsNullOrWhiteSpace(dto.FirmwareVersion))
            {
                var fw = dto.FirmwareVersion.Trim();
                if (!string.Equals(device.FirmwareVersion, fw, StringComparison.Ordinal))
                {
                    device.FirmwareVersion = fw;
                    metadataChanged = true;
                }
            }

            if (!string.IsNullOrWhiteSpace(dto.MacAddress))
            {
                var mac = dto.MacAddress.Trim();
                if (!string.Equals(device.MacAddress, mac, StringComparison.Ordinal))
                {
                    device.MacAddress = mac;
                    metadataChanged = true;
                }
            }

            var resolvedIp = !string.IsNullOrWhiteSpace(dto.IpAddress)
                ? dto.IpAddress.Trim()
                : (!string.IsNullOrWhiteSpace(callerIp) ? callerIp.Trim() : null);
            if (!string.IsNullOrWhiteSpace(resolvedIp) &&
                !string.Equals(device.IpAddress, resolvedIp, StringComparison.Ordinal))
            {
                device.IpAddress = resolvedIp;
                metadataChanged = true;
            }

            device.IsOnline = true;
            device.LastSeen = now;
            device.IsSimulated = isSimulated;

            var lastPersist = _stateStore.GetLastDevicePersistUtc(device.DeviceId) ?? DateTime.MinValue;
            bool shouldPersistDevice = metadataChanged || (now - lastPersist) >= DeviceHeartbeatPersistInterval;

            // 3. Create live reading with unique ephemeral ID for real-time SignalR streaming & 1-min SQL rollup
            var reading = new SensorData
            {
                Id = _stateStore.NextEphemeralReadingId(),
                DeviceId = device.DeviceId,
                SensorValue = dto.SensorValue,
                Temperature = dto.Temperature,
                Ph = calibratedPh,
                Tds = calibratedTds,
                WaterLevel = dto.WaterLevel,
                DissolvedOxygen = dto.DissolvedOxygen,
                AmbientTemp = dto.AmbientTemp,
                Humidity = dto.Humidity,
                LedState = NormalizeActuatorState(dto.LedState),
                PumpState = NormalizeActuatorState(dto.PumpState),
                ActiveSensors = activeSensors,
                Timestamp = now,
                ReceivedAt = now
            };

            _stateStore.RecordLiveReading(reading);
            _telemetryRollup.RecordForPersistence(reading);

            // 4. Evaluate thresholds & alerts against in-memory open alerts (0 SQL queries unless alert state changes)
            var (createdAlerts, resolvedAlerts) = await EvaluateThresholdsAndAlertsInMemoryAsync(
                device,
                reading,
                activeSet,
                settings,
                now,
                ct);

            // 5. Claim/retry commands ONLY if this device actually has active commands in flight
            List<DeviceCommand> toDeliver = new();
            List<DeviceCommand> updatedCommands = new();
            var saveStarted = Stopwatch.GetTimestamp();
            bool performedDbSave = false;

            if (_stateStore.HasActiveCommands(device.DeviceId))
            {
                await CommandClaimLock.WaitAsync(ct);
                try
                {
                    (toDeliver, updatedCommands) = await ClaimAndRetryCommandsAsync(device.DeviceId, now, ct);
                    if (createdAlerts.Count > 0)
                    {
                        _context.AlertLogs.AddRange(createdAlerts);
                    }
                    if (updatedCommands.Count > 0 || createdAlerts.Count > 0)
                    {
                        await _context.SaveChangesAsync(ct);
                        performedDbSave = true;
                    }
                }
                finally
                {
                    CommandClaimLock.Release();
                }
            }
            else if (createdAlerts.Count > 0)
            {
                _context.AlertLogs.AddRange(createdAlerts);
                await _context.SaveChangesAsync(ct);
                performedDbSave = true;
            }

            if (resolvedAlerts.Count > 0)
            {
                var resolvedIds = resolvedAlerts.Select(a => a.Id).ToList();
                await _context.AlertLogs
                    .Where(a => resolvedIds.Contains(a.Id))
                    .ExecuteUpdateAsync(s => s
                        .SetProperty(a => a.Resolved, true)
                        .SetProperty(a => a.ResolvedAt, now), ct);
                performedDbSave = true;
            }

            if (shouldPersistDevice && !newlyRegistered)
            {
                await _context.Devices
                    .Where(d => d.DeviceId == device.DeviceId)
                    .ExecuteUpdateAsync(s => s
                        .SetProperty(d => d.IsOnline, true)
                        .SetProperty(d => d.LastSeen, now)
                        .SetProperty(d => d.IsSimulated, device.IsSimulated)
                        .SetProperty(d => d.System, device.System)
                        .SetProperty(d => d.ActiveSensors, device.ActiveSensors)
                        .SetProperty(d => d.FirmwareVersion, device.FirmwareVersion)
                        .SetProperty(d => d.MacAddress, device.MacAddress)
                        .SetProperty(d => d.IpAddress, device.IpAddress), ct);
                performedDbSave = true;
            }

            _stateStore.UpsertDevice(device, markPersistedNow: shouldPersistDevice);

            foreach (var alert in createdAlerts)
            {
                _stateStore.UpsertOpenAlert(alert);
            }
            foreach (var alert in resolvedAlerts)
            {
                _stateStore.MarkAlertResolved(alert.Id);
            }

            if (performedDbSave)
            {
                PerformanceMetrics.TelemetrySaveDuration.Record(Stopwatch.GetElapsedTime(saveStarted).TotalMilliseconds);
            }

            // 6. Broadcast real-time events (short-circuits in 0ns when no UI clients are connected)
            await _broadcaster.BroadcastTelemetryAsync(reading, ct);
            await _broadcaster.BroadcastDeviceUpdatedAsync(device, ct);

            foreach (var alert in createdAlerts)
            {
                await _broadcaster.BroadcastAlertCreatedAsync(alert, ct);
            }

            foreach (var alert in resolvedAlerts)
            {
                await _broadcaster.BroadcastAlertUpdatedAsync(alert, ct);
            }

            foreach (var cmd in updatedCommands)
            {
                if (cmd.Status == "Sent")
                {
                    PerformanceMetrics.CommandDeliveryDelay.Record(Math.Max(0, (now - cmd.CreatedAt).TotalMilliseconds));
                }
                await _broadcaster.BroadcastCommandUpdatedAsync(cmd, ct);
            }

            if (_broadcaster.HasConnectedClients)
            {
                var statsStarted = Stopwatch.GetTimestamp();
                var stats = await ComputeStatsCoalescedAsync(ct);
                await _broadcaster.BroadcastStatsUpdatedAsync(stats, ct);
                PerformanceMetrics.TelemetryStatsDuration.Record(Stopwatch.GetElapsedTime(statsStarted).TotalMilliseconds);
            }

            PerformanceMetrics.TelemetryDuration.Record(Stopwatch.GetElapsedTime(telemetryStarted).TotalMilliseconds);
            return toDeliver;
        }

        public async Task<List<DeviceCommand>> GetPendingCommandsAsync(string deviceId, CancellationToken ct = default)
        {
            var normalizedId = deviceId.Trim();
            var now = DateTime.UtcNow;

            // Fast path: 0 SQL queries on idle command polls when no commands are pending/in-flight
            if (!_stateStore.HasActiveCommands(normalizedId))
            {
                var cached = await _stateStore.GetDeviceSnapshotAsync(normalizedId, ct);
                if (cached != null)
                {
                    var lastPersist = _stateStore.GetLastDevicePersistUtc(normalizedId) ?? DateTime.MinValue;
                    bool shouldPersist = !cached.IsOnline || (now - lastPersist) >= DeviceHeartbeatPersistInterval;
                    cached.IsOnline = true;
                    cached.LastSeen = now;

                    if (shouldPersist)
                    {
                        await _context.Devices
                            .Where(d => d.DeviceId == normalizedId)
                            .ExecuteUpdateAsync(s => s
                                .SetProperty(d => d.IsOnline, true)
                                .SetProperty(d => d.LastSeen, now), ct);
                    }
                    _stateStore.UpsertDevice(cached, markPersistedNow: shouldPersist);
                }
                return new List<DeviceCommand>();
            }

            List<DeviceCommand> commands;
            await CommandClaimLock.WaitAsync(ct);
            try
            {
                commands = await _context.DeviceCommands
                    .Where(c => c.DeviceId == normalizedId && c.Status == "Pending")
                    .OrderBy(c => c.CreatedAt)
                    .ToListAsync(ct);

                if (commands.Count > 0)
                {
                    foreach (var cmd in commands)
                    {
                        cmd.Status = "Sent";
                        CommandDeliveryTracker[cmd.Id] = (now, 1);
                    }
                    await _context.SaveChangesAsync(ct);
                }
                else
                {
                    bool anySentRemaining = await _context.DeviceCommands
                        .AsNoTracking()
                        .AnyAsync(c => c.DeviceId == normalizedId && (c.Status == "Pending" || c.Status == "Sent"), ct);
                    _stateStore.SetDeviceActiveCommands(normalizedId, anySentRemaining);
                }

                var cached = await _stateStore.GetDeviceSnapshotAsync(normalizedId, ct);
                if (cached != null)
                {
                    var lastPersist = _stateStore.GetLastDevicePersistUtc(normalizedId) ?? DateTime.MinValue;
                    bool shouldPersist = !cached.IsOnline || (now - lastPersist) >= DeviceHeartbeatPersistInterval;
                    cached.IsOnline = true;
                    cached.LastSeen = now;
                    if (shouldPersist)
                    {
                        await _context.Devices
                            .Where(d => d.DeviceId == normalizedId)
                            .ExecuteUpdateAsync(s => s
                                .SetProperty(d => d.IsOnline, true)
                                .SetProperty(d => d.LastSeen, now), ct);
                    }
                    _stateStore.UpsertDevice(cached, markPersistedNow: shouldPersist);
                }
            }
            finally
            {
                CommandClaimLock.Release();
            }

            foreach (var cmd in commands)
            {
                PerformanceMetrics.CommandDeliveryDelay.Record(Math.Max(0, (now - cmd.CreatedAt).TotalMilliseconds));
                await _broadcaster.BroadcastCommandUpdatedAsync(cmd, ct);
            }

            return commands;
        }

        public async Task<bool> ConfirmCommandAsync(CommandConfirmationDto dto, CancellationToken ct = default)
        {
            var normalizedId = dto.DeviceId.Trim();
            var command = await _context.DeviceCommands.FindAsync(new object[] { dto.CommandId }, ct);
            if (command == null || !string.Equals(command.DeviceId, normalizedId, StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            var status = dto.Status?.Trim();
            command.Status = string.Equals(status, "Failed", StringComparison.OrdinalIgnoreCase)
                ? "Failed"
                : "Executed";
            command.Response = dto.Response?.Trim() ?? string.Empty;
            command.ExecutedAt = DateTime.UtcNow;
            CommandDeliveryTracker.TryRemove(command.Id, out _);

            await _context.SaveChangesAsync(ct);

            bool stillHasActive = await _context.DeviceCommands
                .AsNoTracking()
                .AnyAsync(c => c.DeviceId == command.DeviceId && (c.Status == "Pending" || c.Status == "Sent"), ct);
            _stateStore.SetDeviceActiveCommands(command.DeviceId, stillHasActive);

            PerformanceMetrics.CommandConfirmationDelay.Record(Math.Max(0, (command.ExecutedAt.Value - command.CreatedAt).TotalMilliseconds));
            await _broadcaster.BroadcastCommandUpdatedAsync(command, ct);
            return true;
        }

        public Task<List<Device>> GetAllDevicesAsync(CancellationToken ct = default)
            => _stateStore.GetAllDevicesWithLatestAsync(ct);

        public async Task<Device?> GetDeviceByIdAsync(string deviceId, CancellationToken ct = default)
        {
            var normalizedId = deviceId.Trim();
            var device = await _stateStore.GetDeviceSnapshotAsync(normalizedId, ct);
            if (device == null) return null;

            var persistedReadings = await _context.SensorData
                .AsNoTracking()
                .Where(s => s.DeviceId == normalizedId)
                .OrderByDescending(s => s.Timestamp)
                .Take(50)
                .ToListAsync(ct);

            var liveRecent = await _stateStore.GetRecentReadingsAsync(normalizedId, 50, ct);
            var newestPersistedTs = persistedReadings.Count > 0 ? persistedReadings[0].Timestamp : DateTime.MinValue;

            // Merge newer unflushed live 2s readings ahead of persisted 1-minute historical rows
            var mergedReadings = liveRecent
                .Where(r => r.Timestamp > newestPersistedTs)
                .Concat(persistedReadings)
                .OrderByDescending(r => r.Timestamp)
                .Take(50)
                .ToList();

            var commands = await _context.DeviceCommands
                .AsNoTracking()
                .Where(c => c.DeviceId == normalizedId)
                .OrderByDescending(c => c.CreatedAt)
                .Take(20)
                .ToListAsync(ct);

            device.SensorReadings = mergedReadings;
            device.Commands = commands;
            return device;
        }

        public async Task<List<DeviceCommand>> GetDeviceCommandsAsync(string deviceId, int limit = 50, CancellationToken ct = default)
        {
            var clampedLimit = Math.Clamp(limit, 1, 200);
            return await _context.DeviceCommands
                .AsNoTracking()
                .Where(c => c.DeviceId == deviceId.Trim())
                .OrderByDescending(c => c.CreatedAt)
                .Take(clampedLimit)
                .ToListAsync(ct);
        }

        public async Task<Device?> UpdateDeviceAsync(string deviceId, UpdateDeviceDto dto, CancellationToken ct = default)
        {
            var normalizedId = deviceId.Trim();
            var device = await _context.Devices.FirstOrDefaultAsync(d => d.DeviceId == normalizedId, ct);
            if (device == null) return null;

            if (!string.IsNullOrWhiteSpace(dto.Name))
            {
                var trimmedName = dto.Name.Trim();
                device.Name = trimmedName.Length <= 200 ? trimmedName : trimmedName[..200];
            }

            if (!string.IsNullOrWhiteSpace(dto.System))
            {
                var trimmedSys = dto.System.Trim().ToUpperInvariant();
                device.System = trimmedSys.Length <= 64 ? trimmedSys : trimmedSys[..64];
            }

            await _context.SaveChangesAsync(ct);

            // Preserve live in-memory IsOnline & LastSeen when updating name/system
            var liveSnapshot = await _stateStore.GetDeviceSnapshotAsync(normalizedId, ct);
            if (liveSnapshot != null)
            {
                device.IsOnline = liveSnapshot.IsOnline;
                device.LastSeen = liveSnapshot.LastSeen;
            }

            _stateStore.UpsertDevice(device, markPersistedNow: true);
            _simulator.SyncNodeMetadata(device.DeviceId, device.Name, device.System);
            await _broadcaster.BroadcastDeviceUpdatedAsync(device, ct);
            await _broadcaster.BroadcastStatsUpdatedAsync(await _stateStore.ComputeStatsAsync(ct), ct);
            return device;
        }

        public async Task<bool> DeleteDeviceAsync(string deviceId, CancellationToken ct = default)
        {
            var normalizedId = deviceId.Trim();
            var device = await _context.Devices.FirstOrDefaultAsync(d => d.DeviceId == normalizedId, ct);
            if (device == null) return false;

            await _simulator.RemoveNodeAsync(device.DeviceId, ct);
            _telemetryRollup.DiscardDeviceBuffer(device.DeviceId);

            await _context.CircuitLayouts
                .Where(c => c.DeviceId == device.DeviceId)
                .ExecuteDeleteAsync(ct);

            _context.Devices.Remove(device);
            await _context.SaveChangesAsync(ct);

            _stateStore.RemoveDevice(device.DeviceId);
            await _broadcaster.BroadcastDeviceDeletedAsync(device.DeviceId, ct);
            await _broadcaster.BroadcastStatsUpdatedAsync(await _stateStore.ComputeStatsAsync(ct), ct);
            return true;
        }

        public async Task<List<DeviceCommand>> QueueCommandAsync(
            string deviceId,
            CreateCommandDto dto,
            CancellationToken ct = default)
        {
            var (normalizedType, normalizedValue) = ValidateAndNormalizeCommand(dto);
            var targetId = deviceId.Trim();
            var now = DateTime.UtcNow;
            var created = new List<DeviceCommand>();

            if (string.Equals(targetId, "all", StringComparison.OrdinalIgnoreCase))
            {
                var allDevices = await _stateStore.GetAllDevicesWithLatestAsync(ct);
                var onlineDeviceIds = allDevices
                    .Where(d => d.IsOnline)
                    .Select(d => d.DeviceId)
                    .ToList();

                foreach (var id in onlineDeviceIds)
                {
                    var cmd = new DeviceCommand
                    {
                        DeviceId = id,
                        CommandType = normalizedType,
                        CommandValue = normalizedValue,
                        Status = "Pending",
                        CreatedAt = now
                    };
                    _context.DeviceCommands.Add(cmd);
                    created.Add(cmd);
                }

                if (created.Count == 0)
                {
                    return created;
                }
            }
            else
            {
                // Never flip an offline device online just because a command was queued from UI.
                var device = await EnsureDeviceExistsAsync(targetId, markOnline: false, ct: ct);
                var cmd = new DeviceCommand
                {
                    DeviceId = device.DeviceId,
                    CommandType = normalizedType,
                    CommandValue = normalizedValue,
                    Status = "Pending",
                    CreatedAt = now
                };
                _context.DeviceCommands.Add(cmd);
                created.Add(cmd);
            }

            await _context.SaveChangesAsync(ct);

            foreach (var cmd in created)
            {
                _stateStore.SetDeviceActiveCommands(cmd.DeviceId, true);
                await _broadcaster.BroadcastCommandUpdatedAsync(cmd, ct);
                await _simulator.NotifyCommandQueuedAsync(cmd.DeviceId, ct);
                await _channel.NotifyCommandQueuedAsync(cmd.DeviceId);
            }

            return created;
        }

        private static readonly TimeSpan StatsCoalesceWindow = TimeSpan.FromMilliseconds(750);
        private static readonly SemaphoreSlim StatsLock = new(1, 1);
        private static SystemStatsDto? _cachedStats;
        private static long _cachedStatsAt;

        private async Task<SystemStatsDto> ComputeStatsCoalescedAsync(CancellationToken ct)
        {
            await StatsLock.WaitAsync(ct);
            try
            {
                if (_cachedStats != null && Stopwatch.GetElapsedTime(_cachedStatsAt) < StatsCoalesceWindow)
                {
                    PerformanceMetrics.StatsCacheHits.Add(1);
                    return _cachedStats;
                }

                var stats = await _stateStore.ComputeStatsAsync(ct);
                _cachedStats = stats;
                _cachedStatsAt = Stopwatch.GetTimestamp();
                return stats;
            }
            finally
            {
                StatsLock.Release();
            }
        }

        public Task<SystemStatsDto> ComputeStatsAsync(CancellationToken ct = default)
            => _stateStore.ComputeStatsAsync(ct);

        private async Task<(List<AlertLog> Created, List<AlertLog> Resolved)> EvaluateThresholdsAndAlertsInMemoryAsync(
            Device device,
            SensorData reading,
            HashSet<string> activeSet,
            SystemSettings settings,
            DateTime now,
            CancellationToken ct)
        {
            var openAlerts = await _stateStore.GetOpenAlertsForDeviceAsync(device.DeviceId, ct);

            var created = new List<AlertLog>();
            var resolved = new List<AlertLog>();

            // Device just reported telemetry, so auto-resolve any open connection alert.
            foreach (var connAlert in openAlerts.Where(a => a.SensorType == "connection"))
            {
                connAlert.Resolved = true;
                connAlert.ResolvedAt = now;
                resolved.Add(connAlert);
            }

            void EvaluateSensor(
                string activeKey,
                string alertSensorType,
                float value,
                bool isOutOfBounds,
                string severity,
                string message)
            {
                if (!activeSet.Contains(activeKey)) return;

                var existingOpen = openAlerts
                    .Where(a => string.Equals(a.SensorType, alertSensorType, StringComparison.OrdinalIgnoreCase))
                    .ToList();

                if (isOutOfBounds)
                {
                    if (existingOpen.Count == 0)
                    {
                        var alert = new AlertLog
                        {
                            Id = $"alert-{Guid.NewGuid():N}"[..14],
                            DeviceId = device.DeviceId,
                            DeviceName = device.Name,
                            Severity = severity,
                            Message = message,
                            Timestamp = now,
                            Resolved = false,
                            SensorType = alertSensorType,
                            Value = value
                        };
                        created.Add(alert);
                    }
                }
                else
                {
                    foreach (var open in existingOpen)
                    {
                        open.Resolved = true;
                        open.ResolvedAt = now;
                        resolved.Add(open);
                    }
                }
            }

            EvaluateSensor(
                "ph",
                "ph",
                reading.Ph,
                reading.Ph < settings.PhMin || reading.Ph > settings.PhMax,
                (reading.Ph < settings.PhMin - 0.5f || reading.Ph > settings.PhMax + 0.5f) ? "critical" : "warning",
                $"Reservoir pH out of range ({reading.Ph:F2} pH; target {settings.PhMin:F1}-{settings.PhMax:F1})");

            EvaluateSensor(
                "tds",
                "tds",
                reading.Tds,
                reading.Tds < settings.TdsMin || reading.Tds > settings.TdsMax,
                (reading.Tds < settings.TdsMin * 0.7f || reading.Tds > settings.TdsMax * 1.25f) ? "critical" : "warning",
                $"Nutrient TDS out of range ({reading.Tds:F0} ppm; target {settings.TdsMin:F0}-{settings.TdsMax:F0})");

            EvaluateSensor(
                "temperature",
                "waterTemp",
                reading.Temperature,
                reading.Temperature < settings.TempMin || reading.Temperature > settings.TempMax,
                "warning",
                $"Water temperature out of range ({reading.Temperature:F1} °C; target {settings.TempMin:F1}-{settings.TempMax:F1})");

            EvaluateSensor(
                "waterLevel",
                "waterLevel",
                reading.WaterLevel,
                reading.WaterLevel < settings.WaterLevelMin,
                reading.WaterLevel < settings.WaterLevelMin * 0.5f ? "critical" : "warning",
                $"Reservoir water level low ({reading.WaterLevel:F0}%; min {settings.WaterLevelMin:F0}%)");

            EvaluateSensor(
                "humidity",
                "humidity",
                reading.Humidity,
                reading.Humidity < settings.HumidityMin || reading.Humidity > settings.HumidityMax,
                "warning",
                $"Greenhouse humidity out of range ({reading.Humidity:F0}%; target {settings.HumidityMin:F0}-{settings.HumidityMax:F0})");

            EvaluateSensor(
                "dissolvedOxygen",
                "dissolvedOxygen",
                reading.DissolvedOxygen,
                reading.DissolvedOxygen < 5.0f,
                reading.DissolvedOxygen < 4.0f ? "critical" : "warning",
                $"Dissolved oxygen low ({reading.DissolvedOxygen:F2} mg/L; min 5.0 mg/L)");

            return (created, resolved);
        }

        private async Task<(List<DeviceCommand> ToDeliver, List<DeviceCommand> Updated)> ClaimAndRetryCommandsAsync(
            string deviceId,
            DateTime now,
            CancellationToken ct)
        {
            var candidates = await _context.DeviceCommands
                .Where(c => c.DeviceId == deviceId && (c.Status == "Pending" || c.Status == "Sent"))
                .OrderBy(c => c.CreatedAt)
                .ToListAsync(ct);

            var toDeliver = new List<DeviceCommand>();
            var updated = new List<DeviceCommand>();

            foreach (var cmd in candidates)
            {
                if (cmd.Status == "Pending")
                {
                    cmd.Status = "Sent";
                    CommandDeliveryTracker[cmd.Id] = (now, 1);
                    toDeliver.Add(cmd);
                    updated.Add(cmd);
                }
                else if (cmd.Status == "Sent")
                {
                    var track = CommandDeliveryTracker.GetOrAdd(cmd.Id, _ => (cmd.CreatedAt, 1));
                    if ((now - track.LastSentAt) > TimeSpan.FromSeconds(20))
                    {
                        if (track.Attempts >= 3)
                        {
                            cmd.Status = "Failed";
                            cmd.ExecutedAt = now;
                            cmd.Response = "No device confirmation received after 3 delivery attempts";
                            CommandDeliveryTracker.TryRemove(cmd.Id, out _);
                            updated.Add(cmd);
                            _logger.LogWarning("Command {CommandId} for {DeviceId} marked Failed after 3 attempts.", cmd.Id, deviceId);
                        }
                        else
                        {
                            CommandDeliveryTracker[cmd.Id] = (now, track.Attempts + 1);
                            toDeliver.Add(cmd);
                        }
                    }
                }
            }

            bool stillHasActive = candidates.Any(c => c.Status == "Pending" || c.Status == "Sent");
            _stateStore.SetDeviceActiveCommands(deviceId, stillHasActive);

            return (toDeliver, updated);
        }

        private static string ResolveActiveSensors(SensorDataDto dto)
        {
            if (!string.IsNullOrWhiteSpace(dto.ActiveSensors))
            {
                return dto.ActiveSensors.Trim();
            }

            if (dto.Ph == 0f && dto.Temperature == 0f && dto.WaterLevel == 0f && dto.DissolvedOxygen == 0f)
            {
                if (dto.Tds == 0f && dto.AmbientTemp == 0f && dto.Humidity == 0f && dto.SensorValue == 0f)
                {
                    return string.Empty;
                }
                return "tds";
            }

            return "ph,tds,temperature,waterLevel,dissolvedOxygen,ambientTemp,humidity,moisture";
        }

        private static HashSet<string> ParseActiveSensors(string activeSensors)
        {
            return new HashSet<string>(
                activeSensors.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries),
                StringComparer.OrdinalIgnoreCase);
        }

        private static string NormalizeActuatorState(string? val)
        {
            var trimmed = val?.Trim().ToLowerInvariant();
            return trimmed is "on" or "1" or "true" or "high" ? "on" : "off";
        }

        private static (string CommandType, string CommandValue) ValidateAndNormalizeCommand(CreateCommandDto dto)
        {
            if (string.IsNullOrWhiteSpace(dto.CommandType))
            {
                throw new ArgumentException("commandType is required.");
            }

            var type = dto.CommandType.Trim().ToLowerInvariant();
            var value = dto.CommandValue?.Trim() ?? string.Empty;

            switch (type)
            {
                case "led":
                case "pump":
                    var lower = value.ToLowerInvariant();
                    if (lower is not ("on" or "off" or "1" or "0"))
                    {
                        throw new ArgumentException($"Invalid {type} value '{value}'. Expected on, off, 1, or 0.");
                    }
                    return (type, lower is "on" or "1" ? "on" : "off");

                case "pump_duration":
                    if (!int.TryParse(value, out int durationSec) || durationSec < 1 || durationSec > 300)
                    {
                        throw new ArgumentException("pump_duration must be an integer between 1 and 300 seconds.");
                    }
                    return (type, durationSec.ToString());

                case "sensor_interval":
                    if (string.Equals(value, "adaptive", StringComparison.OrdinalIgnoreCase) || value == "0")
                    {
                        return (type, "0");
                    }
                    if (!int.TryParse(value, out int intervalSec) || intervalSec < 1 || intervalSec > 3600)
                    {
                        throw new ArgumentException("sensor_interval must be 'adaptive' (or 0) or an integer between 1 and 3600 seconds.");
                    }
                    return (type, intervalSec.ToString());

                case "gpio_write":
                    var parts = value.Split(':', 2, StringSplitOptions.TrimEntries);
                    if (parts.Length != 2
                        || !int.TryParse(parts[0], out int pin)
                        || parts[1].ToLowerInvariant() is not ("0" or "1" or "on" or "off" or "high" or "low"))
                    {
                        throw new ArgumentException("gpio_write must be formatted as '<pin>:<0|1|on|off|high|low>'.");
                    }
                    if (!SafeOutputGpios.Contains(pin))
                    {
                        throw new ArgumentException($"GPIO pin {pin} is not in safe output whitelist (allowed: {string.Join(", ", SafeOutputGpios.OrderBy(p => p))}).");
                    }
                    return (type, $"{pin}:{parts[1].ToLowerInvariant()}");

                case "restart":
                    return (type, value);

                default:
                    throw new ArgumentException($"Unsupported commandType '{dto.CommandType}'.");
            }
        }
    }
}
