using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using IoTBackend.Data;
using IoTBackend.Models;

namespace IoTBackend.Services
{
    /// <summary>
    /// Periodically marks non-simulated hardware nodes offline when no telemetry is received
    /// within the configured watchdog timeout and emits connection alerts.
    /// </summary>
    public sealed class DeviceWatchdogService : BackgroundService
    {
        private readonly IServiceScopeFactory _scopeFactory;
        private readonly IRealtimeBroadcaster _broadcaster;
        private readonly IConfiguration _configuration;
        private readonly ILogger<DeviceWatchdogService> _logger;

        public DeviceWatchdogService(
            IServiceScopeFactory scopeFactory,
            IRealtimeBroadcaster broadcaster,
            IConfiguration configuration,
            ILogger<DeviceWatchdogService> logger)
        {
            _scopeFactory = scopeFactory;
            _broadcaster = broadcaster;
            _configuration = configuration;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            using var timer = new PeriodicTimer(TimeSpan.FromSeconds(5));

            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    await CheckOfflineDevicesAsync(stoppingToken);
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "DeviceWatchdogService iteration failed");
                }

                if (!await timer.WaitForNextTickAsync(stoppingToken))
                {
                    break;
                }
            }
        }

        private async Task CheckOfflineDevicesAsync(CancellationToken ct)
        {
            int timeoutSeconds = _configuration.GetValue("DeviceWatchdog:OfflineTimeoutSeconds", 15);
            if (timeoutSeconds < 5) timeoutSeconds = 5;

            var cutoff = DateTime.UtcNow.AddSeconds(-timeoutSeconds);

            using var scope = _scopeFactory.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<IoTDbContext>();
            var deviceService = scope.ServiceProvider.GetRequiredService<IDeviceService>();

            var staleDevices = await db.Devices
                .Where(d => d.IsOnline && !d.IsSimulated && d.LastSeen < cutoff)
                .ToListAsync(ct);

            if (staleDevices.Count == 0) return;

            var staleIds = staleDevices.Select(d => d.DeviceId).ToList();
            var existingOpenConnectionAlerts = await db.AlertLogs
                .AsNoTracking()
                .Where(a => !a.Resolved && a.SensorType == "connection" && staleIds.Contains(a.DeviceId))
                .Select(a => a.DeviceId)
                .ToListAsync(ct);

            var alertedSet = new HashSet<string>(existingOpenConnectionAlerts, StringComparer.OrdinalIgnoreCase);
            var createdAlerts = new List<AlertLog>();
            var now = DateTime.UtcNow;

            foreach (var device in staleDevices)
            {
                device.IsOnline = false;

                if (!alertedSet.Contains(device.DeviceId))
                {
                    var alert = new AlertLog
                    {
                        Id = $"alert-{Guid.NewGuid():N}"[..14],
                        DeviceId = device.DeviceId,
                        DeviceName = device.Name.Length <= 200 ? device.Name : device.Name[..200],
                        Severity = "critical",
                        Message = $"Node '{device.Name}' ({device.DeviceId}) went offline (no heartbeat for >{timeoutSeconds}s).",
                        Timestamp = now,
                        Resolved = false,
                        SensorType = "connection"
                    };
                    db.AlertLogs.Add(alert);
                    createdAlerts.Add(alert);
                    alertedSet.Add(device.DeviceId);
                }
            }

            await db.SaveChangesAsync(ct);

            foreach (var device in staleDevices)
            {
                await _broadcaster.BroadcastDeviceUpdatedAsync(device, ct);
            }

            foreach (var alert in createdAlerts)
            {
                await _broadcaster.BroadcastAlertCreatedAsync(alert, ct);
            }

            var stats = await deviceService.ComputeStatsAsync(ct);
            await _broadcaster.BroadcastStatsUpdatedAsync(stats, ct);
        }
    }
}
