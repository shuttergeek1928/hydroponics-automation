using System;
using System.Collections.Concurrent;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using IoTBackend.Data;
using IoTBackend.DTOs;

namespace IoTBackend.Services
{
    /// <summary>
    /// Evaluates active AutomationSchedules every 15 seconds and dispatches watering,
    /// nutrient dosing, and lighting commands to target devices once per minute window.
    /// </summary>
    public sealed class ScheduleAutomationService : BackgroundService
    {
        private readonly ConcurrentDictionary<string, string> _lastTriggeredMinute = new();
        private readonly IServiceScopeFactory _scopeFactory;
        private readonly ILogger<ScheduleAutomationService> _logger;

        public ScheduleAutomationService(
            IServiceScopeFactory scopeFactory,
            ILogger<ScheduleAutomationService> logger)
        {
            _scopeFactory = scopeFactory;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            using var timer = new PeriodicTimer(TimeSpan.FromSeconds(15));

            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    await EvaluateSchedulesAsync(stoppingToken);
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "ScheduleAutomationService iteration failed");
                }

                if (!await timer.WaitForNextTickAsync(stoppingToken))
                {
                    break;
                }
            }
        }

        private async Task EvaluateSchedulesAsync(CancellationToken ct)
        {
            var localNow = DateTime.Now;
            var currentHHmm = localNow.ToString("HH:mm");
            var minuteKey = localNow.ToString("yyyy-MM-dd HH:mm");

            using var scope = _scopeFactory.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<IoTDbContext>();
            var deviceService = scope.ServiceProvider.GetRequiredService<IDeviceService>();

            var schedules = await db.AutomationSchedules
                .AsNoTracking()
                .Where(s => s.Active)
                .ToListAsync(ct);

            foreach (var schedule in schedules)
            {
                if (string.IsNullOrWhiteSpace(schedule.TargetDevice)) continue;

                var target = schedule.TargetDevice.Trim();
                bool targetExists = string.Equals(target, "all", StringComparison.OrdinalIgnoreCase)
                    || await db.Devices.AsNoTracking().AnyAsync(d => d.DeviceId == target, ct);
                if (!targetExists) continue;

                // Trigger start window once per minute.
                if (string.Equals(schedule.TimeStart?.Trim(), currentHHmm, StringComparison.Ordinal))
                {
                    var triggerKey = $"{schedule.Id}:start";
                    if (_lastTriggeredMinute.TryGetValue(triggerKey, out var prev) && prev == minuteKey)
                    {
                        continue;
                    }
                    _lastTriggeredMinute[triggerKey] = minuteKey;

                    await ExecuteScheduleStartAsync(target, schedule.Type, schedule.Duration, deviceService, ct);
                }

                // Trigger end window once per minute when configured.
                if (!string.IsNullOrWhiteSpace(schedule.TimeEnd) &&
                    string.Equals(schedule.TimeEnd.Trim(), currentHHmm, StringComparison.Ordinal))
                {
                    var triggerKey = $"{schedule.Id}:end";
                    if (_lastTriggeredMinute.TryGetValue(triggerKey, out var prev) && prev == minuteKey)
                    {
                        continue;
                    }
                    _lastTriggeredMinute[triggerKey] = minuteKey;

                    var offType = string.Equals(schedule.Type?.Trim(), "lighting", StringComparison.OrdinalIgnoreCase)
                        ? "led"
                        : "pump";

                    await SafeQueueCommandAsync(deviceService, target, offType, "off", ct);
                }
            }
        }

        private async Task ExecuteScheduleStartAsync(
            string targetDevice,
            string? scheduleType,
            int? durationMinutes,
            IDeviceService deviceService,
            CancellationToken ct)
        {
            var normalizedType = scheduleType?.Trim().ToLowerInvariant() ?? string.Empty;

            if (normalizedType == "lighting")
            {
                await SafeQueueCommandAsync(deviceService, targetDevice, "led", "on", ct);
                return;
            }

            // Watering or nutrient schedules operate the pump relay.
            int durationSeconds = Math.Max(1, (durationMinutes ?? 1) * 60);
            if (durationSeconds <= 300)
            {
                await SafeQueueCommandAsync(deviceService, targetDevice, "pump_duration", durationSeconds.ToString(), ct);
            }
            else
            {
                await SafeQueueCommandAsync(deviceService, targetDevice, "pump", "on", ct);

                // Schedule a delayed shutoff for durations exceeding the 300s firmware safety cap.
                _ = Task.Run(async () =>
                {
                    try
                    {
                        await Task.Delay(TimeSpan.FromSeconds(durationSeconds), ct);
                        using var offScope = _scopeFactory.CreateScope();
                        var offDb = offScope.ServiceProvider.GetRequiredService<IoTDbContext>();
                        bool stillExists = string.Equals(targetDevice, "all", StringComparison.OrdinalIgnoreCase)
                            || await offDb.Devices.AsNoTracking().AnyAsync(d => d.DeviceId == targetDevice, ct);
                        if (!stillExists) return;

                        var scopedDeviceService = offScope.ServiceProvider.GetRequiredService<IDeviceService>();
                        await SafeQueueCommandAsync(scopedDeviceService, targetDevice, "pump", "off", ct);
                    }
                    catch (OperationCanceledException)
                    {
                        // Host shutting down
                    }
                    catch (Exception ex)
                    {
                        _logger.LogWarning(ex, "Delayed schedule shutoff failed for {DeviceId}", targetDevice);
                    }
                }, ct);
            }
        }

        private async Task SafeQueueCommandAsync(
            IDeviceService deviceService,
            string targetDevice,
            string commandType,
            string commandValue,
            CancellationToken ct)
        {
            try
            {
                await deviceService.QueueCommandAsync(targetDevice, new CreateCommandDto
                {
                    CommandType = commandType,
                    CommandValue = commandValue
                }, ct);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Schedule failed to queue {CommandType}={CommandValue} for {DeviceId}",
                    commandType, commandValue, targetDevice);
            }
        }
    }
}
