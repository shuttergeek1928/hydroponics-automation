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
    /// Evaluates hardware heartbeats in memory every 5 seconds and only touches SQL Server
    /// on the rare transition when an online non-simulated node crosses the offline timeout.
    /// </summary>
    public sealed class DeviceWatchdogService : BackgroundService
    {
        private readonly IServiceScopeFactory _scopeFactory;
        private readonly IRuntimeStateStore _stateStore;
        private readonly IRealtimeBroadcaster _broadcaster;
        private readonly IConfiguration _configuration;
        private readonly ILogger<DeviceWatchdogService> _logger;

        public DeviceWatchdogService(
            IServiceScopeFactory scopeFactory,
            IRuntimeStateStore stateStore,
            IRealtimeBroadcaster broadcaster,
            IConfiguration configuration,
            ILogger<DeviceWatchdogService> logger)
        {
            _scopeFactory = scopeFactory;
            _stateStore = stateStore;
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

            var now = DateTime.UtcNow;
            var cutoff = now.AddSeconds(-timeoutSeconds);

            // Pure in-memory check (0 SQL queries when no device just went stale)
            var staleSnapshots = await _stateStore.GetStaleOnlineHardwareDevicesAsync(cutoff, ct);
            if (staleSnapshots.Count == 0) return;

            using var scope = _scopeFactory.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<IoTDbContext>();

            var staleIds = staleSnapshots.Select(d => d.DeviceId).ToList();
            await db.Devices
                .Where(d => staleIds.Contains(d.DeviceId))
                .ExecuteUpdateAsync(s => s.SetProperty(d => d.IsOnline, false), ct);

            var createdAlerts = new List<AlertLog>();
            foreach (var device in staleSnapshots)
            {
                device.IsOnline = false;
                _stateStore.UpsertDevice(device, markPersistedNow: true);

                if (!await _stateStore.HasOpenAlertAsync(device.DeviceId, "connection", ct))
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
                }
            }

            if (createdAlerts.Count > 0)
            {
                await db.SaveChangesAsync(ct);
                foreach (var alert in createdAlerts)
                {
                    _stateStore.UpsertOpenAlert(alert);
                }
            }

            foreach (var device in staleSnapshots)
            {
                await _broadcaster.BroadcastDeviceUpdatedAsync(device, ct);
            }

            foreach (var alert in createdAlerts)
            {
                await _broadcaster.BroadcastAlertCreatedAsync(alert, ct);
            }

            var stats = await _stateStore.ComputeStatsAsync(ct);
            await _broadcaster.BroadcastStatsUpdatedAsync(stats, ct);
        }
    }
}
