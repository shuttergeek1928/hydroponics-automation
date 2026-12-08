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
        private static readonly ConcurrentDictionary<int, (DateTime LastSentAt, int Attempts)> CommandDeliveryTracker = new();
        private static readonly SemaphoreSlim CommandClaimLock = new(1, 1);
        private static readonly HashSet<int> SafeOutputGpios = new() { 2, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27 };

        private readonly IoTDbContext _context;
        private readonly IRealtimeBroadcaster _broadcaster;
        private readonly IHardwareSimulatorService _simulator;
        private readonly IDeviceChannel _channel;
        private readonly ILogger<DeviceService> _logger;

        public DeviceService(
            IoTDbContext context,
            IRealtimeBroadcaster broadcaster,
            IHardwareSimulatorService simulator,
            IDeviceChannel channel,
            ILogger<DeviceService> logger)
        {
            _channel = channel;
            _context = context;
            _broadcaster = broadcaster;
            _simulator = simulator;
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
                    CreatedAt = DateTime.UtcNow,
                    IsOnline = markOnline,
                    LastSeen = DateTime.UtcNow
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
                        device.LastSeen = DateTime.UtcNow;
                        await _context.SaveChangesAsync(ct);
                    }
                }
            }
            else if (markOnline)
            {
                device.IsOnline = true;
                device.LastSeen = DateTime.UtcNow;
                await _context.SaveChangesAsync(ct);
            }

            return device;
        }

        public async Task SetDeviceOfflineAsync(string deviceId, CancellationToken ct = default)
        {
            var device = await _context.Devices.FirstOrDefaultAsync(d => d.DeviceId == deviceId.Trim(), ct);
            if (device == null) return;

            if (device.IsOnline)
            {
                device.IsOnline = false;
                await _context.SaveChangesAsync(ct);
                await _broadcaster.BroadcastDeviceUpdatedAsync(device, ct);
                var stats = await ComputeStatsAsync(ct);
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

            var settings = await _context.SystemSettings
                .AsNoTracking()
                .OrderBy(s => s.Id)
                .FirstOrDefaultAsync(ct) ?? new SystemSettings();

            var activeSensors = ResolveActiveSensors(dto);
            var activeSet = ParseActiveSensors(activeSensors);

            float calibratedPh = activeSet.Contains("ph")
                ? MathF.Round(Math.Clamp(dto.Ph + settings.CalibrationPhOffset, 0f, 14f), 3)
                : dto.Ph;

            float calibratedTds = activeSet.Contains("tds")
                ? MathF.Round(Math.Max(0f, dto.Tds * settings.CalibrationTdsFactor), 2)
                : dto.Tds;

            var device = await _context.Devices.FirstOrDefaultAsync(d => d.DeviceId == normalizedId, ct);
            if (device == null)
            {
                device = await EnsureDeviceExistsAsync(normalizedId, markOnline: true, dto.DeviceName, dto.System, ct);
            }
            else if (!isSimulated && !string.IsNullOrWhiteSpace(dto.System))
            {
                var trimmedSys = dto.System.Trim().ToUpperInvariant();
                device.System = trimmedSys.Length <= 64 ? trimmedSys : trimmedSys[..64];
            }

            device.IsOnline = true;
            device.LastSeen = now;
            device.IsSimulated = isSimulated;
            device.ActiveSensors = activeSensors;

            if (!string.IsNullOrWhiteSpace(dto.FirmwareVersion))
            {
                device.FirmwareVersion = dto.FirmwareVersion.Trim();
            }
            if (!string.IsNullOrWhiteSpace(dto.MacAddress))
            {
                device.MacAddress = dto.MacAddress.Trim();
            }
            if (!string.IsNullOrWhiteSpace(dto.IpAddress))
            {
                device.IpAddress = dto.IpAddress.Trim();
            }
            else if (!string.IsNullOrWhiteSpace(callerIp))
            {
                device.IpAddress = callerIp.Trim();
            }

            var reading = new SensorData
            {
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
            _context.SensorData.Add(reading);

            var (createdAlerts, resolvedAlerts) = await EvaluateThresholdsAndAlertsAsync(
                device,
                reading,
                activeSet,
                settings,
                now,
                ct);

            List<DeviceCommand> toDeliver;
            List<DeviceCommand> updatedCommands;
            await CommandClaimLock.WaitAsync(ct);
            try
            {
                (toDeliver, updatedCommands) = await ClaimAndRetryCommandsAsync(device.DeviceId, now, ct);
                var saveStarted = Stopwatch.GetTimestamp();
                await _context.SaveChangesAsync(ct);
                PerformanceMetrics.TelemetrySaveDuration.Record(Stopwatch.GetElapsedTime(saveStarted).TotalMilliseconds);
            }
            finally
            {
                CommandClaimLock.Release();
            }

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

            var statsStarted = Stopwatch.GetTimestamp();
            var stats = await ComputeStatsCoalescedAsync(ct);
            await _broadcaster.BroadcastStatsUpdatedAsync(stats, ct);
            PerformanceMetrics.TelemetryStatsDuration.Record(Stopwatch.GetElapsedTime(statsStarted).TotalMilliseconds);
            PerformanceMetrics.TelemetryDuration.Record(Stopwatch.GetElapsedTime(telemetryStarted).TotalMilliseconds);

            return toDeliver;
        }

        public async Task<List<DeviceCommand>> GetPendingCommandsAsync(string deviceId, CancellationToken ct = default)
        {
            var normalizedId = deviceId.Trim();
            var now = DateTime.UtcNow;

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
                }

                var device = await _context.Devices.FirstOrDefaultAsync(d => d.DeviceId == normalizedId, ct);
                if (device != null)
                {
                    device.IsOnline = true;
                    device.LastSeen = now;
                }

                if (commands.Count > 0 || device != null)
                {
                    await _context.SaveChangesAsync(ct);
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
            var command = await _context.DeviceCommands.FindAsync(new object[] { dto.CommandId }, ct);
            if (command == null || !string.Equals(command.DeviceId, dto.DeviceId.Trim(), StringComparison.OrdinalIgnoreCase))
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
            PerformanceMetrics.CommandConfirmationDelay.Record(Math.Max(0, (command.ExecutedAt.Value - command.CreatedAt).TotalMilliseconds));
            await _broadcaster.BroadcastCommandUpdatedAsync(command, ct);
            return true;
        }

        public async Task<List<Device>> GetAllDevicesAsync(CancellationToken ct = default)
        {
            return await _context.Devices
                .AsNoTracking()
                .Include(d => d.SensorReadings.OrderByDescending(s => s.Timestamp).Take(1))
                .AsSplitQuery()
                .OrderBy(d => d.DeviceId)
                .ToListAsync(ct);
        }

        public async Task<Device?> GetDeviceByIdAsync(string deviceId, CancellationToken ct = default)
        {
            return await _context.Devices
                .AsNoTracking()
                .Include(d => d.SensorReadings.OrderByDescending(s => s.Timestamp).Take(50))
                .Include(d => d.Commands.OrderByDescending(c => c.CreatedAt).Take(20))
                .AsSplitQuery()
                .FirstOrDefaultAsync(d => d.DeviceId == deviceId.Trim(), ct);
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
            var device = await _context.Devices.FirstOrDefaultAsync(d => d.DeviceId == deviceId.Trim(), ct);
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
            _simulator.SyncNodeMetadata(device.DeviceId, device.Name, device.System);
            await _broadcaster.BroadcastDeviceUpdatedAsync(device, ct);
            await _broadcaster.BroadcastStatsUpdatedAsync(await ComputeStatsAsync(ct), ct);
            return device;
        }

        public async Task<bool> DeleteDeviceAsync(string deviceId, CancellationToken ct = default)
        {
            var device = await _context.Devices.FirstOrDefaultAsync(d => d.DeviceId == deviceId.Trim(), ct);
            if (device == null) return false;

            await _simulator.RemoveNodeAsync(device.DeviceId, ct);

            var layouts = await _context.CircuitLayouts
                .Where(c => c.DeviceId == device.DeviceId)
                .ToListAsync(ct);
            if (layouts.Count > 0)
            {
                _context.CircuitLayouts.RemoveRange(layouts);
            }

            _context.Devices.Remove(device);
            await _context.SaveChangesAsync(ct);
            await _broadcaster.BroadcastDeviceDeletedAsync(device.DeviceId, ct);
            await _broadcaster.BroadcastStatsUpdatedAsync(await ComputeStatsAsync(ct), ct);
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
                var onlineDeviceIds = await _context.Devices
                    .AsNoTracking()
                    .Where(d => d.IsOnline)
                    .Select(d => d.DeviceId)
                    .ToListAsync(ct);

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
                await _broadcaster.BroadcastCommandUpdatedAsync(cmd, ct);
                await _simulator.NotifyCommandQueuedAsync(cmd.DeviceId, ct);
                await _channel.NotifyCommandQueuedAsync(cmd.DeviceId);
            }

            return created;
        }

        // Many devices report every ~2s; share one stats computation per short window instead of one per reading.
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

                var stats = await ComputeStatsAsync(ct);
                _cachedStats = stats;
                _cachedStatsAt = Stopwatch.GetTimestamp();
                return stats;
            }
            finally
            {
                StatsLock.Release();
            }
        }

        public async Task<SystemStatsDto> ComputeStatsAsync(CancellationToken ct = default)
        {
            var devices = await _context.Devices.AsNoTracking().ToListAsync(ct);
            if (devices.Count == 0)
            {
                return new SystemStatsDto();
            }

            int onlineDevices = devices.Count(d => d.IsOnline);
            int offlineDevices = devices.Count - onlineDevices;

            var latestReadings = await _context.Devices
                .AsNoTracking()
                .Select(d => _context.SensorData
                    .Where(s => s.DeviceId == d.DeviceId)
                    .OrderByDescending(s => s.Timestamp)
                    .FirstOrDefault())
                .Where(s => s != null)
                .ToListAsync(ct);

            var settings = await _context.SystemSettings
                .AsNoTracking()
                .OrderBy(s => s.Id)
                .FirstOrDefaultAsync(ct) ?? new SystemSettings();

            var openAlertDevices = await _context.AlertLogs
                .AsNoTracking()
                .Where(a => !a.Resolved)
                .Select(a => a.DeviceId)
                .Distinct()
                .ToListAsync(ct);

            var alertDeviceSet = new HashSet<string>(openAlertDevices, StringComparer.OrdinalIgnoreCase);

            var phValues = new List<float>();
            var tdsValues = new List<float>();
            var tempValues = new List<float>();
            var doValues = new List<float>();

            foreach (var r in latestReadings)
            {
                if (r == null) continue;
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

        private async Task<(List<AlertLog> Created, List<AlertLog> Resolved)> EvaluateThresholdsAndAlertsAsync(
            Device device,
            SensorData reading,
            HashSet<string> activeSet,
            SystemSettings settings,
            DateTime now,
            CancellationToken ct)
        {
            var openAlerts = await _context.AlertLogs
                .Where(a => a.DeviceId == device.DeviceId && !a.Resolved)
                .ToListAsync(ct);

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
                        _context.AlertLogs.Add(alert);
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
                $"Greenhouse humidity out of range ({reading.Humidity:F0}%; target {settings.HumidityMin:F0}-{settings.HumidityMax:F0}%)");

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
                    if (!int.TryParse(value, out int intervalSec) || intervalSec < 1 || intervalSec > 3600)
                    {
                        throw new ArgumentException("sensor_interval must be an integer between 1 and 3600 seconds.");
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
