using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Logging;
using IoTBackend.DTOs;
using IoTBackend.Hubs;
using IoTBackend.Models;

namespace IoTBackend.Services
{
    /// <summary>
    /// Broadcasts real-time telemetry, device status, alerts, commands, schedules, settings,
    /// circuit layouts, and simulator updates to connected SignalR clients.
    /// </summary>
    public interface IRealtimeBroadcaster
    {
        bool HasConnectedClients { get; }
        Task BroadcastTelemetryAsync(SensorData reading, CancellationToken ct = default);
        Task BroadcastDeviceUpdatedAsync(Device device, CancellationToken ct = default);
        Task BroadcastDeviceDeletedAsync(string deviceId, CancellationToken ct = default);
        Task BroadcastCommandUpdatedAsync(DeviceCommand command, CancellationToken ct = default);
        Task BroadcastAlertCreatedAsync(AlertLog alert, CancellationToken ct = default);
        Task BroadcastAlertUpdatedAsync(AlertLog alert, CancellationToken ct = default);
        Task BroadcastAlertsClearedAsync(CancellationToken ct = default);
        Task BroadcastStatsUpdatedAsync(SystemStatsDto stats, CancellationToken ct = default);
        Task BroadcastSettingsUpdatedAsync(SystemSettings settings, CancellationToken ct = default);
        Task BroadcastSchedulesUpdatedAsync(IReadOnlyList<AutomationSchedule> schedules, CancellationToken ct = default);
        Task BroadcastCircuitUpdatedAsync(CircuitLayoutDto layout, CancellationToken ct = default);
        Task BroadcastSimulatorNodeUpdatedAsync(SimulatedNodeStateDto node, CancellationToken ct = default);
        Task BroadcastSimulatorSerialLogAsync(SimulatorSerialLogDto log, CancellationToken ct = default);
    }

    public sealed class RealtimeBroadcaster : IRealtimeBroadcaster
    {
        private readonly IHubContext<HydroponicsHub> _hubContext;
        private readonly ILogger<RealtimeBroadcaster> _logger;

        public RealtimeBroadcaster(
            IHubContext<HydroponicsHub> hubContext,
            ILogger<RealtimeBroadcaster> logger)
        {
            _hubContext = hubContext;
            _logger = logger;
        }

        public bool HasConnectedClients => HydroponicsHub.HasConnectedClients;

        public Task BroadcastTelemetryAsync(SensorData reading, CancellationToken ct = default)
            => SafeSendAsync("TelemetryReceived", reading, ct);

        public Task BroadcastDeviceUpdatedAsync(Device device, CancellationToken ct = default)
            => SafeSendAsync("DeviceUpdated", device, ct);

        public Task BroadcastDeviceDeletedAsync(string deviceId, CancellationToken ct = default)
            => SafeSendAsync("DeviceDeleted", new { deviceId }, ct);

        public Task BroadcastCommandUpdatedAsync(DeviceCommand command, CancellationToken ct = default)
            => SafeSendAsync("CommandUpdated", command, ct);

        public Task BroadcastAlertCreatedAsync(AlertLog alert, CancellationToken ct = default)
            => SafeSendAsync("AlertCreated", alert, ct);

        public Task BroadcastAlertUpdatedAsync(AlertLog alert, CancellationToken ct = default)
            => SafeSendAsync("AlertUpdated", alert, ct);

        public Task BroadcastAlertsClearedAsync(CancellationToken ct = default)
            => SafeSendNoArgAsync("AlertsCleared", ct);

        public Task BroadcastStatsUpdatedAsync(SystemStatsDto stats, CancellationToken ct = default)
            => SafeSendAsync("StatsUpdated", stats, ct);

        public Task BroadcastSettingsUpdatedAsync(SystemSettings settings, CancellationToken ct = default)
            => SafeSendAsync("SettingsUpdated", settings, ct);

        public Task BroadcastSchedulesUpdatedAsync(IReadOnlyList<AutomationSchedule> schedules, CancellationToken ct = default)
            => SafeSendAsync("SchedulesUpdated", schedules, ct);

        public Task BroadcastCircuitUpdatedAsync(CircuitLayoutDto layout, CancellationToken ct = default)
            => SafeSendAsync("CircuitUpdated", layout, ct);

        public Task BroadcastSimulatorNodeUpdatedAsync(SimulatedNodeStateDto node, CancellationToken ct = default)
            => SafeSendAsync("SimulatorNodeUpdated", node, ct);

        public Task BroadcastSimulatorSerialLogAsync(SimulatorSerialLogDto log, CancellationToken ct = default)
            => SafeSendAsync("SimulatorSerialLog", log, ct);

        private async Task SafeSendAsync<T>(string method, T payload, CancellationToken ct)
        {
            if (!HydroponicsHub.HasConnectedClients) return;

            try
            {
                await _hubContext.Clients.All.SendAsync(method, payload, ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                // Shutdown or caller cancelled
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "SignalR broadcast failed for {Method}", method);
            }
        }

        private async Task SafeSendNoArgAsync(string method, CancellationToken ct)
        {
            if (!HydroponicsHub.HasConnectedClients) return;

            try
            {
                await _hubContext.Clients.All.SendAsync(method, ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                // Shutdown or caller cancelled
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "SignalR broadcast failed for {Method}", method);
            }
        }
    }
}
