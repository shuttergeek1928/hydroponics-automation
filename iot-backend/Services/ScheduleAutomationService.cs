using System;
using System.Collections.Concurrent;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using IoTBackend.DTOs;

namespace IoTBackend.Services
{
    /// <summary>
    /// Evaluates active AutomationSchedules purely in memory every 15 seconds (reloaded only
    /// when a schedule is edited) and only opens a database scope at the exact minute a schedule fires.
    /// </summary>
    public sealed class ScheduleAutomationService : BackgroundService
    {
        private readonly ConcurrentDictionary<string, string> _lastTriggeredMinute = new();
        private readonly IRuntimeStateStore _stateStore;
        private readonly IServiceScopeFactory _scopeFactory;
        private readonly ILogger<ScheduleAutomationService> _logger;

        public ScheduleAutomationService(
            IRuntimeStateStore stateStore,
            IServiceScopeFactory scopeFactory,
            ILogger<ScheduleAutomationService> logger)
        {
            _stateStore = stateStore;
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
            // Pure in-memory read (0 SQL queries)
            var schedules = await _stateStore.GetActiveSchedulesAsync(ct);
            if (schedules.Count == 0) return;

            var localNow = DateTime.Now;
            var currentHHmm = localNow.ToString("HH:mm");
            var minuteKey = localNow.ToString("yyyy-MM-dd HH:mm");

            IServiceScope? lazyScope = null;
            IDeviceService? lazyDeviceService = null;

            IDeviceService GetDeviceService()
            {
                if (lazyDeviceService == null)
                {
                    lazyScope = _scopeFactory.CreateScope();
                    lazyDeviceService = lazyScope.ServiceProvider.GetRequiredService<IDeviceService>();
                }
                return lazyDeviceService;
            }

            try
            {
                foreach (var schedule in schedules)
                {
                    if (string.IsNullOrWhiteSpace(schedule.TargetDevice)) continue;

                    bool matchStart = string.Equals(schedule.TimeStart?.Trim(), currentHHmm, StringComparison.Ordinal);
                    bool matchEnd = !string.IsNullOrWhiteSpace(schedule.TimeEnd) &&
                                    string.Equals(schedule.TimeEnd.Trim(), currentHHmm, StringComparison.Ordinal);

                    // Fast path: skip immediately in memory when neither start nor end time matches current minute.
                    if (!matchStart && !matchEnd) continue;

                    var target = schedule.TargetDevice.Trim();
                    bool targetExists = string.Equals(target, "all", StringComparison.OrdinalIgnoreCase)
                        || await _stateStore.DeviceExistsAsync(target, ct);
                    if (!targetExists) continue;

                    if (matchStart)
                    {
                        var triggerKey = $"{schedule.Id}:start";
                        if (!_lastTriggeredMinute.TryGetValue(triggerKey, out var prev) || prev != minuteKey)
                        {
                            _lastTriggeredMinute[triggerKey] = minuteKey;
                            await ExecuteScheduleStartAsync(target, schedule.Type, schedule.Duration, GetDeviceService(), ct);
                        }
                    }

                    if (matchEnd)
                    {
                        var triggerKey = $"{schedule.Id}:end";
                        if (!_lastTriggeredMinute.TryGetValue(triggerKey, out var prev) || prev != minuteKey)
                        {
                            _lastTriggeredMinute[triggerKey] = minuteKey;
                            var offType = string.Equals(schedule.Type?.Trim(), "lighting", StringComparison.OrdinalIgnoreCase)
                                ? "led"
                                : "pump";

                            await SafeQueueCommandAsync(GetDeviceService(), target, offType, "off", ct);
                        }
                    }
                }
            }
            finally
            {
                lazyScope?.Dispose();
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
                        bool stillExists = string.Equals(targetDevice, "all", StringComparison.OrdinalIgnoreCase)
                            || await _stateStore.DeviceExistsAsync(targetDevice, ct);
                        if (!stillExists) return;

                        using var offScope = _scopeFactory.CreateScope();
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
