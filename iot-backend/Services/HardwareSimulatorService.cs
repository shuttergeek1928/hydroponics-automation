using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using IoTBackend.DTOs;
using IoTBackend.Models;

namespace IoTBackend.Services
{
    /// <summary>
    /// Manages virtual ESP32 hydroponic nodes with realistic pin electrical modeling,
    /// closed-loop actuator physics, serial monitor logging, and telemetry/command loops.
    /// </summary>
    public interface IHardwareSimulatorService
    {
        List<SimulatedNodeStateDto> GetNodes();
        SimulatedNodeStateDto? GetNode(string deviceId);
        Task<SimulatedNodeStateDto> CreateNodeAsync(CreateSimulatedNodeDto dto, CancellationToken ct = default);
        Task<SimulatedNodeStateDto?> StartAsync(string deviceId, CancellationToken ct = default);
        Task<SimulatedNodeStateDto?> StopAsync(string deviceId, CancellationToken ct = default);
        Task<SimulatedNodeStateDto?> UpdateNodePinsAsync(string deviceId, SimulatorPinPatchDto patch, CancellationToken ct = default);
        Task<SimulatedNodeStateDto?> TriggerSampleAsync(string deviceId, CancellationToken ct = default);
        Task<SimulatedNodeStateDto?> ApplyPresetAsync(string deviceId, string preset, CancellationToken ct = default);
        void SyncNodeMetadata(string deviceId, string name, string system);
        Task<bool> RemoveNodeAsync(string deviceId, CancellationToken ct = default);
        Task NotifyCommandQueuedAsync(string deviceId, CancellationToken ct = default);
        List<SimulatorSerialLogDto> GetLogs(string? deviceId = null, int limit = 200);
        void ClearLogs(string? deviceId = null);
    }

    public sealed class HardwareSimulatorService : BackgroundService, IHardwareSimulatorService
    {
        private const int MaxLogsPerDevice = 300;
        private const float AdcReferenceVoltage = 3.3f;
        private const int AdcResolution = 4095;
        private const int AdaptiveCruiseIntervalMs = 30000;
        private const int AdaptiveFastIntervalMs = 2000;
        private const int PumpSettlingTailSeconds = 25;
        private const int DeltaBurstHoldSeconds = 15;
        private static readonly HashSet<int> SafeOutputGpios = new() { 2, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27 };

        private sealed class InternalSimNode
        {
            public SemaphoreSlim Gate { get; } = new(1, 1);
            public bool IsPollingCommands { get; set; }
            public bool PendingCommandPoll { get; set; }
            public string DeviceId { get; set; } = string.Empty;
            public string Name { get; set; } = string.Empty;
            public string System { get; set; } = "NFT";
            public bool IsRunning { get; set; }
            public bool ClosedLoopPhysics { get; set; } = true;
            // 0 = 3-Gear Adaptive Mode (30s cruise / 2s pump + 25s settling tail & delta burst)
            public int SensorIntervalMs { get; set; } = 0;
            public float Ph { get; set; } = 6.0f;
            public float Tds { get; set; } = 950f;
            public float Temperature { get; set; } = 21.0f;
            public float WaterLevel { get; set; } = 85.0f;
            public float DissolvedOxygen { get; set; } = 7.2f;
            public float AmbientTemp { get; set; } = 24.0f;
            public float Humidity { get; set; } = 60.0f;
            public float Moisture { get; set; } = 68.0f;
            public bool EnablePh { get; set; } = true;
            public bool EnableTds { get; set; } = true;
            public bool EnableWaterTemp { get; set; } = true;
            public bool EnableWaterLevel { get; set; } = true;
            public bool EnableDo { get; set; } = true;
            public bool EnableAmbientTemp { get; set; } = true;
            public bool EnableHumidity { get; set; } = true;
            public bool EnableMoisture { get; set; } = true;
            public string LedState { get; set; } = "off";
            public string PumpState { get; set; } = "off";
            public int PumpRemainingSeconds { get; set; }
            public int PumpSettlingRemainingSeconds { get; set; }
            public int DeltaBurstRemainingSeconds { get; set; }
            public string CurrentGear { get; set; } = string.Empty;
            public bool HasLastSent { get; set; }
            public float LastSentPh { get; set; }
            public float LastSentTds { get; set; }
            public float LastSentTemperature { get; set; }
            public float LastSentWaterLevel { get; set; }
            public float LastSentDo { get; set; }
            public float LastSentAmbientTemp { get; set; }
            public float LastSentHumidity { get; set; }
            public float LastSentMoisture { get; set; }
            public long UptimeSeconds { get; set; }
            public long TxCount { get; set; }
            public long RxCommandCount { get; set; }
            public DateTime? LastTelemetryAt { get; set; }
            public string MacAddress { get; set; } = "24:6F:28:AB:10:01";
        }

        private readonly ConcurrentDictionary<string, InternalSimNode> _nodes = new(StringComparer.OrdinalIgnoreCase);
        private readonly ConcurrentDictionary<string, LinkedList<SimulatorSerialLogDto>> _logs = new(StringComparer.OrdinalIgnoreCase);
        private readonly object _logLock = new();
        private long _logSequence;

        private readonly IServiceScopeFactory _scopeFactory;
        private readonly IRealtimeBroadcaster _broadcaster;
        private readonly ILogger<HardwareSimulatorService> _logger;

        public HardwareSimulatorService(
            IServiceScopeFactory scopeFactory,
            IRealtimeBroadcaster broadcaster,
            IHostEnvironment environment,
            IConfiguration configuration,
            ILogger<HardwareSimulatorService> logger)
        {
            _scopeFactory = scopeFactory;
            _broadcaster = broadcaster;
            _logger = logger;

            bool autoStart = configuration.GetValue<bool?>("Simulator:AutoStart") ?? environment.IsDevelopment();
            SeedDefaultNode(autoStart);
        }

        private void SeedDefaultNode(bool autoStart)
        {
            var defaultNode = new InternalSimNode
            {
                DeviceId = "ESP32_SIM_001",
                Name = "ESP32 Virtual Lab Node",
                System = "NFT",
                IsRunning = autoStart,
                ClosedLoopPhysics = true,
                SensorIntervalMs = 0,
                Ph = 6.0f,
                Tds = 950f,
                Temperature = 21.0f,
                WaterLevel = 85.0f,
                DissolvedOxygen = 7.2f,
                AmbientTemp = 24.0f,
                Humidity = 60.0f,
                Moisture = 68.0f,
                EnablePh = true,
                EnableTds = true,
                EnableWaterTemp = true,
                EnableWaterLevel = true,
                EnableDo = true,
                EnableAmbientTemp = true,
                EnableHumidity = true,
                EnableMoisture = true,
                MacAddress = "24:6F:28:51:00:01"
            };

            _nodes[defaultNode.DeviceId] = defaultNode;
            AppendLog(
                defaultNode.DeviceId,
                "INFO",
                autoStart
                    ? "Virtual ESP32 Lab Node initialized and auto-started (Development mode)."
                    : "Virtual ESP32 Lab Node initialized in STOPPED mode (Production optimization; start manually when needed).");
        }

        public List<SimulatedNodeStateDto> GetNodes()
        {
            return _nodes.Values
                .OrderBy(n => n.DeviceId, StringComparer.OrdinalIgnoreCase)
                .Select(ToDto)
                .ToList();
        }

        public SimulatedNodeStateDto? GetNode(string deviceId)
        {
            if (string.IsNullOrWhiteSpace(deviceId)) return null;
            return _nodes.TryGetValue(deviceId.Trim(), out var node) ? ToDto(node) : null;
        }

        public async Task<SimulatedNodeStateDto> CreateNodeAsync(CreateSimulatedNodeDto dto, CancellationToken ct = default)
        {
            var deviceId = string.IsNullOrWhiteSpace(dto.DeviceId)
                ? $"ESP32_SIM_{_nodes.Count + 1:D3}"
                : dto.DeviceId.Trim();

            if (deviceId.Length > 128)
            {
                throw new ArgumentException("deviceId must be 128 characters or fewer.");
            }

            var node = new InternalSimNode
            {
                DeviceId = deviceId,
                Name = string.IsNullOrWhiteSpace(dto.Name) ? $"Virtual Node {deviceId}" : dto.Name.Trim(),
                System = string.IsNullOrWhiteSpace(dto.System) ? "NFT" : dto.System.Trim().ToUpperInvariant(),
                IsRunning = true,
                ClosedLoopPhysics = true,
                SensorIntervalMs = 0,
                Tds = 950f,
                EnableTds = true,
                EnablePh = !dto.TdsOnlyMode,
                EnableWaterTemp = !dto.TdsOnlyMode,
                EnableWaterLevel = !dto.TdsOnlyMode,
                EnableDo = !dto.TdsOnlyMode,
                EnableAmbientTemp = !dto.TdsOnlyMode,
                EnableHumidity = !dto.TdsOnlyMode,
                EnableMoisture = !dto.TdsOnlyMode,
                Ph = dto.TdsOnlyMode ? 0f : 6.0f,
                Temperature = dto.TdsOnlyMode ? 0f : 21.0f,
                WaterLevel = dto.TdsOnlyMode ? 0f : 85.0f,
                DissolvedOxygen = dto.TdsOnlyMode ? 0f : 7.2f,
                AmbientTemp = dto.TdsOnlyMode ? 0f : 24.0f,
                Humidity = dto.TdsOnlyMode ? 0f : 60.0f,
                Moisture = dto.TdsOnlyMode ? 0f : 68.0f,
                MacAddress = $"24:6F:28:51:{(_nodes.Count + 1):X2}:01"
            };

            if (!_nodes.TryAdd(deviceId, node))
            {
                throw new InvalidOperationException($"Simulated node '{deviceId}' already exists.");
            }

            await EmitLogAsync(deviceId, "INFO",
                dto.TdsOnlyMode
                    ? $"Spawned virtual node {deviceId} in TDS-only probe mode."
                    : $"Spawned virtual node {deviceId} ({node.System}) with full sensor suite.",
                ct);

            await PushTelemetryInternalAsync(node, ct);
            var snapshot = ToDto(node);
            await _broadcaster.BroadcastSimulatorNodeUpdatedAsync(snapshot, ct);
            return snapshot;
        }

        public async Task<SimulatedNodeStateDto?> StartAsync(string deviceId, CancellationToken ct = default)
        {
            if (!_nodes.TryGetValue(deviceId.Trim(), out var node)) return null;

            await node.Gate.WaitAsync(ct);
            try
            {
                node.IsRunning = true;
            }
            finally
            {
                node.Gate.Release();
            }

            await EmitLogAsync(node.DeviceId, "INFO", "Virtual ESP32 node started.", ct);
            await PushTelemetryInternalAsync(node, ct);
            var snapshot = ToDto(node);
            await _broadcaster.BroadcastSimulatorNodeUpdatedAsync(snapshot, ct);
            return snapshot;
        }

        public async Task<SimulatedNodeStateDto?> StopAsync(string deviceId, CancellationToken ct = default)
        {
            if (!_nodes.TryGetValue(deviceId.Trim(), out var node)) return null;

            await node.Gate.WaitAsync(ct);
            try
            {
                node.IsRunning = false;
                node.PumpRemainingSeconds = 0;
                node.PumpState = "off";
            }
            finally
            {
                node.Gate.Release();
            }

            await EmitLogAsync(node.DeviceId, "WARN", "Virtual ESP32 node stopped by operator.", ct);

            // Mark persisted device offline immediately so UI reflects stop state.
            try
            {
                using var scope = _scopeFactory.CreateScope();
                var deviceService = scope.ServiceProvider.GetRequiredService<IDeviceService>();
                await deviceService.SetDeviceOfflineAsync(node.DeviceId, ct);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Failed to mark stopped simulated node {DeviceId} offline", node.DeviceId);
            }

            var snapshot = ToDto(node);
            await _broadcaster.BroadcastSimulatorNodeUpdatedAsync(snapshot, ct);
            return snapshot;
        }

        public async Task<SimulatedNodeStateDto?> UpdateNodePinsAsync(string deviceId, SimulatorPinPatchDto patch, CancellationToken ct = default)
        {
            if (string.IsNullOrWhiteSpace(deviceId) || !_nodes.TryGetValue(deviceId.Trim(), out var node))
            {
                return null;
            }

            await node.Gate.WaitAsync(ct);
            try
            {
                if (patch.Ph.HasValue) node.Ph = Math.Clamp(patch.Ph.Value, 0f, 14f);
                if (patch.Tds.HasValue) node.Tds = Math.Clamp(patch.Tds.Value, 0f, 3000f);
                if (patch.Temperature.HasValue) node.Temperature = Math.Clamp(patch.Temperature.Value, 0f, 50f);
                if (patch.WaterLevel.HasValue) node.WaterLevel = Math.Clamp(patch.WaterLevel.Value, 0f, 100f);
                if (patch.DissolvedOxygen.HasValue) node.DissolvedOxygen = Math.Clamp(patch.DissolvedOxygen.Value, 0f, 20f);
                if (patch.AmbientTemp.HasValue) node.AmbientTemp = Math.Clamp(patch.AmbientTemp.Value, -10f, 60f);
                if (patch.Humidity.HasValue) node.Humidity = Math.Clamp(patch.Humidity.Value, 0f, 100f);
                if (patch.Moisture.HasValue) node.Moisture = Math.Clamp(patch.Moisture.Value, 0f, 100f);

                if (patch.EnablePh.HasValue) node.EnablePh = patch.EnablePh.Value;
                if (patch.EnableTds.HasValue) node.EnableTds = patch.EnableTds.Value;
                if (patch.EnableWaterTemp.HasValue) node.EnableWaterTemp = patch.EnableWaterTemp.Value;
                if (patch.EnableWaterLevel.HasValue) node.EnableWaterLevel = patch.EnableWaterLevel.Value;
                if (patch.EnableDo.HasValue) node.EnableDo = patch.EnableDo.Value;
                if (patch.EnableAmbientTemp.HasValue) node.EnableAmbientTemp = patch.EnableAmbientTemp.Value;
                if (patch.EnableHumidity.HasValue) node.EnableHumidity = patch.EnableHumidity.Value;
                if (patch.EnableMoisture.HasValue) node.EnableMoisture = patch.EnableMoisture.Value;

                if (!string.IsNullOrWhiteSpace(patch.LedState))
                {
                    node.LedState = NormalizeState(patch.LedState);
                }

                if (!string.IsNullOrWhiteSpace(patch.PumpState))
                {
                    var nextPump = NormalizeState(patch.PumpState);
                    if (node.PumpState == "on" && nextPump == "off")
                    {
                        node.PumpSettlingRemainingSeconds = PumpSettlingTailSeconds;
                    }
                    else if (nextPump == "on")
                    {
                        node.PumpSettlingRemainingSeconds = 0;
                    }
                    node.PumpState = nextPump;
                    if (node.PumpState == "off") node.PumpRemainingSeconds = 0;
                }

                if (patch.SensorIntervalMs.HasValue)
                {
                    node.SensorIntervalMs = patch.SensorIntervalMs.Value <= 0
                        ? 0
                        : Math.Clamp(patch.SensorIntervalMs.Value, 500, 3600000);
                }

                if (patch.ClosedLoopPhysics.HasValue)
                {
                    node.ClosedLoopPhysics = patch.ClosedLoopPhysics.Value;
                }
            }
            finally
            {
                node.Gate.Release();
            }

            if (patch.PushImmediately)
            {
                await PushTelemetryInternalAsync(node, ct);
            }

            var snapshot = ToDto(node);
            await _broadcaster.BroadcastSimulatorNodeUpdatedAsync(snapshot, ct);
            return snapshot;
        }

        public async Task<SimulatedNodeStateDto?> TriggerSampleAsync(string deviceId, CancellationToken ct = default)
        {
            if (string.IsNullOrWhiteSpace(deviceId) || !_nodes.TryGetValue(deviceId.Trim(), out var node))
            {
                return null;
            }

            await EmitLogAsync(node.DeviceId, "INFO", "Manual ADC sample & telemetry upload triggered.", ct);
            await PushTelemetryInternalAsync(node, ct);
            var snapshot = ToDto(node);
            await _broadcaster.BroadcastSimulatorNodeUpdatedAsync(snapshot, ct);
            return snapshot;
        }

        public async Task<SimulatedNodeStateDto?> ApplyPresetAsync(string deviceId, string preset, CancellationToken ct = default)
        {
            if (string.IsNullOrWhiteSpace(deviceId) || !_nodes.TryGetValue(deviceId.Trim(), out var node))
            {
                return null;
            }

            var key = (preset ?? "optimal").Trim().ToLowerInvariant();
            await node.Gate.WaitAsync(ct);
            try
            {
                switch (key)
                {
                    case "optimal":
                        node.EnablePh = true;
                        node.EnableTds = true;
                        node.EnableWaterTemp = true;
                        node.EnableWaterLevel = true;
                        node.EnableDo = true;
                        node.EnableAmbientTemp = true;
                        node.EnableHumidity = true;
                        node.EnableMoisture = true;
                        node.Ph = 6.0f;
                        node.Tds = 950f;
                        node.Temperature = 21.0f;
                        node.WaterLevel = 88.0f;
                        node.DissolvedOxygen = 7.4f;
                        node.AmbientTemp = 24.0f;
                        node.Humidity = 60.0f;
                        node.Moisture = 70.0f;
                        break;

                    case "tds_only":
                        node.EnablePh = false;
                        node.EnableTds = true;
                        node.EnableWaterTemp = false;
                        node.EnableWaterLevel = false;
                        node.EnableDo = false;
                        node.EnableAmbientTemp = false;
                        node.EnableHumidity = false;
                        node.EnableMoisture = false;
                        node.Ph = 0f;
                        node.Tds = 950f;
                        node.Temperature = 0f;
                        node.WaterLevel = 0f;
                        node.DissolvedOxygen = 0f;
                        node.AmbientTemp = 0f;
                        node.Humidity = 0f;
                        node.Moisture = 0f;
                        break;

                    case "nutrient_burn":
                        node.EnableTds = true;
                        node.EnablePh = true;
                        node.EnableWaterTemp = true;
                        node.Tds = 1850f;
                        node.Ph = 5.1f;
                        node.Temperature = 25.5f;
                        break;

                    case "ph_crash":
                        node.EnablePh = true;
                        node.EnableDo = true;
                        node.Ph = 4.2f;
                        node.DissolvedOxygen = 4.5f;
                        break;

                    case "low_water":
                        node.EnableWaterLevel = true;
                        node.EnableDo = true;
                        node.WaterLevel = 18.0f;
                        node.DissolvedOxygen = 3.6f;
                        node.PumpState = "off";
                        node.PumpRemainingSeconds = 0;
                        break;

                    default:
                        throw new ArgumentException($"Unknown simulator preset '{preset}'.");
                }
            }
            finally
            {
                node.Gate.Release();
            }

            await EmitLogAsync(node.DeviceId, "INFO", $"Applied simulator preset '{key}'.", ct);
            if (node.IsRunning)
            {
                await PushTelemetryInternalAsync(node, ct);
            }

            var snapshot = ToDto(node);
            await _broadcaster.BroadcastSimulatorNodeUpdatedAsync(snapshot, ct);
            return snapshot;
        }

        public void SyncNodeMetadata(string deviceId, string name, string system)
        {
            if (string.IsNullOrWhiteSpace(deviceId)) return;
            if (!_nodes.TryGetValue(deviceId.Trim(), out var node)) return;

            node.Gate.Wait();
            try
            {
                if (!string.IsNullOrWhiteSpace(name))
                {
                    var trimmedName = name.Trim();
                    node.Name = trimmedName.Length <= 200 ? trimmedName : trimmedName[..200];
                }

                if (!string.IsNullOrWhiteSpace(system))
                {
                    var trimmedSys = system.Trim().ToUpperInvariant();
                    node.System = trimmedSys.Length <= 64 ? trimmedSys : trimmedSys[..64];
                }
            }
            finally
            {
                node.Gate.Release();
            }

            _ = _broadcaster.BroadcastSimulatorNodeUpdatedAsync(ToDto(node));
        }

        public async Task<bool> RemoveNodeAsync(string deviceId, CancellationToken ct = default)
        {
            if (string.IsNullOrWhiteSpace(deviceId)) return false;
            var normalizedId = deviceId.Trim();
            if (!_nodes.TryRemove(normalizedId, out var removed))
            {
                return false;
            }

            await removed.Gate.WaitAsync(ct);
            try
            {
                removed.IsRunning = false;
                removed.PumpRemainingSeconds = 0;
                removed.PumpState = "off";
            }
            finally
            {
                removed.Gate.Release();
            }

            ClearLogs(normalizedId);
            return true;
        }

        public Task NotifyCommandQueuedAsync(string deviceId, CancellationToken ct = default)
        {
            if (string.IsNullOrWhiteSpace(deviceId)) return Task.CompletedTask;
            if (!_nodes.TryGetValue(deviceId.Trim(), out var node))
            {
                return Task.CompletedTask;
            }

            // Fire-and-forget immediate command pickup so the caller's HTTP POST returns fast.
            _ = Task.Run(async () =>
            {
                try
                {
                    await node.Gate.WaitAsync(CancellationToken.None);
                    try
                    {
                        if (!node.IsRunning) return;
                        if (node.IsPollingCommands)
                        {
                            node.PendingCommandPoll = true;
                            return;
                        }
                        node.IsPollingCommands = true;
                    }
                    finally
                    {
                        node.Gate.Release();
                    }

                    try
                    {
                        while (true)
                        {
                            await PollAndExecuteCommandsAsync(node, CancellationToken.None);

                            await node.Gate.WaitAsync(CancellationToken.None);
                            try
                            {
                                if (!node.IsRunning || !node.PendingCommandPoll)
                                {
                                    node.PendingCommandPoll = false;
                                    node.IsPollingCommands = false;
                                    break;
                                }
                                node.PendingCommandPoll = false;
                            }
                            finally
                            {
                                node.Gate.Release();
                            }
                        }
                    }
                    catch
                    {
                        await node.Gate.WaitAsync(CancellationToken.None);
                        try
                        {
                            node.PendingCommandPoll = false;
                            node.IsPollingCommands = false;
                        }
                        finally
                        {
                            node.Gate.Release();
                        }
                        throw;
                    }
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "Immediate simulator command poll failed for {DeviceId}", node.DeviceId);
                }
            });

            return Task.CompletedTask;
        }

        public List<SimulatorSerialLogDto> GetLogs(string? deviceId = null, int limit = 200)
        {
            var clamped = Math.Clamp(limit, 1, 500);
            lock (_logLock)
            {
                if (!string.IsNullOrWhiteSpace(deviceId))
                {
                    if (_logs.TryGetValue(deviceId.Trim(), out var list))
                    {
                        return list.Reverse().Take(clamped).Reverse().ToList();
                    }
                    return new List<SimulatorSerialLogDto>();
                }

                return _logs.Values
                    .SelectMany(l => l)
                    .OrderBy(l => l.Id)
                    .TakeLast(clamped)
                    .ToList();
            }
        }

        public void ClearLogs(string? deviceId = null)
        {
            lock (_logLock)
            {
                if (!string.IsNullOrWhiteSpace(deviceId))
                {
                    if (_logs.TryGetValue(deviceId.Trim(), out var list))
                    {
                        list.Clear();
                    }
                }
                else
                {
                    _logs.Clear();
                }
            }
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            using var timer = new PeriodicTimer(TimeSpan.FromSeconds(1));

            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    foreach (var node in _nodes.Values)
                    {
                        if (stoppingToken.IsCancellationRequested) break;
                        if (!node.IsRunning) continue;
                        await TickNodeAsync(node, stoppingToken);
                    }
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception ex)
                {
                    _logger.LogError(ex, "Unhandled error in HardwareSimulatorService tick loop");
                }

                if (!await timer.WaitForNextTickAsync(stoppingToken))
                {
                    break;
                }
            }
        }

        private async Task TickNodeAsync(InternalSimNode node, CancellationToken ct)
        {
            bool shouldPushTelemetry = false;
            bool pumpCycleCompleted = false;
            string? gearLogMessage = null;

            await node.Gate.WaitAsync(ct);
            try
            {
                if (!node.IsRunning) return;

                node.UptimeSeconds += 1;

                if (node.PumpRemainingSeconds > 0)
                {
                    node.PumpRemainingSeconds -= 1;
                    if (node.PumpRemainingSeconds == 0)
                    {
                        node.PumpState = "off";
                        node.PumpSettlingRemainingSeconds = PumpSettlingTailSeconds;
                        pumpCycleCompleted = true;
                    }
                }
                else if (node.PumpState == "off" && node.PumpSettlingRemainingSeconds > 0)
                {
                    node.PumpSettlingRemainingSeconds -= 1;
                }

                if (node.DeltaBurstRemainingSeconds > 0)
                {
                    node.DeltaBurstRemainingSeconds -= 1;
                }

                if (node.ClosedLoopPhysics)
                {
                    ApplyClosedLoopPhysics(node);
                }

                if (node.SensorIntervalMs == 0 && node.HasLastSent && ExceedsAdaptiveDeadband(node))
                {
                    node.DeltaBurstRemainingSeconds = DeltaBurstHoldSeconds;
                }

                var (gearKey, gearLabel, effectiveIntervalMs) = ResolveEffectiveInterval(node);
                if (!string.Equals(node.CurrentGear, gearKey, StringComparison.Ordinal))
                {
                    node.CurrentGear = gearKey;
                    gearLogMessage = gearLabel;
                }

                var now = DateTime.UtcNow;
                if (!node.LastTelemetryAt.HasValue ||
                    (now - node.LastTelemetryAt.Value).TotalMilliseconds >= effectiveIntervalMs ||
                    pumpCycleCompleted)
                {
                    shouldPushTelemetry = true;
                }
            }
            finally
            {
                node.Gate.Release();
            }

            if (pumpCycleCompleted)
            {
                await EmitLogAsync(node.DeviceId, "RELAY", "[PUMP] Non-blocking duration cycle completed. Relay turned OFF (entering 25s settling tail).", ct);
            }

            if (gearLogMessage != null)
            {
                await EmitLogAsync(node.DeviceId, "INFO", gearLogMessage, ct);
            }

            if (shouldPushTelemetry)
            {
                await PushTelemetryInternalAsync(node, ct);
            }

            await _broadcaster.BroadcastSimulatorNodeUpdatedAsync(ToDto(node), ct);
        }

        private static (string Key, string LogLine, int IntervalMs) ResolveEffectiveInterval(InternalSimNode node)
        {
            if (node.SensorIntervalMs > 0)
            {
                return ($"FIXED:{node.SensorIntervalMs}", $"[ADAPTIVE] Manual fixed telemetry interval ({node.SensorIntervalMs}ms)", node.SensorIntervalMs);
            }
            if (node.PumpState == "on")
            {
                return ("PUMP_TURBO", "[ADAPTIVE] Gear 3 -> PUMP / DOSING TURBO (2s live stream)", AdaptiveFastIntervalMs);
            }
            if (node.PumpSettlingRemainingSeconds > 0)
            {
                return ("PUMP_SETTLING", "[ADAPTIVE] Gear 3b -> POST-PUMP SETTLING TAIL (2s stream for 25s)", AdaptiveFastIntervalMs);
            }
            if (node.DeltaBurstRemainingSeconds > 0)
            {
                return ("DELTA_BURST", "[ADAPTIVE] Gear 2 -> DELTA BURST (sensor shift detected; 2s stream)", AdaptiveFastIntervalMs);
            }
            return ("STEADY_CRUISE", "[ADAPTIVE] Gear 1 -> STEADY CRUISE (30s telemetry + 10s WS ping)", AdaptiveCruiseIntervalMs);
        }

        private static bool ExceedsAdaptiveDeadband(InternalSimNode node)
        {
            if (node.EnablePh && MathF.Abs(node.Ph - node.LastSentPh) >= 0.03f) return true;
            if (node.EnableTds && MathF.Abs(node.Tds - node.LastSentTds) >= 10.0f) return true;
            if (node.EnableWaterTemp && MathF.Abs(node.Temperature - node.LastSentTemperature) >= 0.20f) return true;
            if (node.EnableWaterLevel && MathF.Abs(node.WaterLevel - node.LastSentWaterLevel) >= 1.0f) return true;
            if (node.EnableMoisture && MathF.Abs(node.Moisture - node.LastSentMoisture) >= 1.5f) return true;
            if (node.EnableDo && MathF.Abs(node.DissolvedOxygen - node.LastSentDo) >= 0.15f) return true;
            if (node.EnableAmbientTemp && MathF.Abs(node.AmbientTemp - node.LastSentAmbientTemp) >= 0.30f) return true;
            if (node.EnableHumidity && MathF.Abs(node.Humidity - node.LastSentHumidity) >= 1.5f) return true;
            return false;
        }

        private static void ApplyClosedLoopPhysics(InternalSimNode node)
        {
            var rng = Random.Shared;
            bool mixingActive = node.PumpState == "on" || node.PumpSettlingRemainingSeconds > 0;

            if (node.EnablePh)
            {
                float phSpan = mixingActive ? 0.02f : 0.003f;
                node.Ph = MathF.Round(Math.Clamp(node.Ph + (float)((rng.NextDouble() - 0.5) * phSpan), 0f, 14f), 2);
            }
            if (node.EnableTds)
            {
                float tdsSpan = mixingActive ? 4.0f : 0.6f;
                node.Tds = MathF.Round(Math.Clamp(node.Tds + (float)((rng.NextDouble() - 0.5) * tdsSpan), 0f, 3000f), 1);
            }
            if (node.EnableWaterTemp)
            {
                float tempSpan = mixingActive ? 0.05f : 0.01f;
                node.Temperature = MathF.Round(Math.Clamp(node.Temperature + (float)((rng.NextDouble() - 0.5) * tempSpan), 0f, 50f), 2);
            }
            if (node.EnableAmbientTemp)
            {
                float targetDrift = node.LedState == "on" ? 0.004f : -0.002f;
                node.AmbientTemp = MathF.Round(Math.Clamp(node.AmbientTemp + targetDrift + (float)((rng.NextDouble() - 0.5) * 0.02), -10f, 60f), 2);
            }
            if (node.EnableHumidity)
            {
                float humDrift = node.LedState == "on" ? -0.01f : 0.005f;
                node.Humidity = MathF.Round(Math.Clamp(node.Humidity + humDrift + (float)((rng.NextDouble() - 0.5) * 0.05), 0f, 100f), 1);
            }
            if (node.EnableDo)
            {
                float doDrift = node.PumpState == "on" ? 0.03f : -0.002f;
                node.DissolvedOxygen = MathF.Round(Math.Clamp(node.DissolvedOxygen + doDrift + (float)((rng.NextDouble() - 0.5) * 0.01), 0f, 16f), 2);
            }
            if (node.EnableMoisture)
            {
                float moistDrift = node.PumpState == "on" ? 0.35f : (node.PumpSettlingRemainingSeconds > 0 ? 0.08f : -0.02f);
                node.Moisture = MathF.Round(Math.Clamp(node.Moisture + moistDrift + (float)((rng.NextDouble() - 0.5) * 0.04), 0f, 100f), 1);
            }
            if (node.EnableWaterLevel)
            {
                float lvlDrift = node.PumpState == "on" ? -0.03f : 0f;
                node.WaterLevel = MathF.Round(Math.Clamp(node.WaterLevel + lvlDrift + (float)((rng.NextDouble() - 0.5) * 0.02), 0f, 100f), 1);
            }
        }

        private async Task PushTelemetryInternalAsync(InternalSimNode node, CancellationToken ct)
        {
            SensorDataDto dto;
            await node.Gate.WaitAsync(ct);
            try
            {
                var active = new List<string>();
                if (node.EnablePh) active.Add("ph");
                if (node.EnableTds) active.Add("tds");
                if (node.EnableWaterTemp) active.Add("temperature");
                if (node.EnableWaterLevel) active.Add("waterLevel");
                if (node.EnableDo) active.Add("dissolvedOxygen");
                if (node.EnableAmbientTemp) active.Add("ambientTemp");
                if (node.EnableHumidity) active.Add("humidity");
                if (node.EnableMoisture) active.Add("moisture");

                dto = new SensorDataDto
                {
                    DeviceId = node.DeviceId,
                    DeviceName = node.Name,
                    SensorValue = node.EnableMoisture ? node.Moisture : 0f,
                    Temperature = node.EnableWaterTemp ? node.Temperature : 0f,
                    Ph = node.EnablePh ? node.Ph : 0f,
                    Tds = node.EnableTds ? node.Tds : 0f,
                    WaterLevel = node.EnableWaterLevel ? node.WaterLevel : 0f,
                    DissolvedOxygen = node.EnableDo ? node.DissolvedOxygen : 0f,
                    AmbientTemp = node.EnableAmbientTemp ? node.AmbientTemp : 0f,
                    Humidity = node.EnableHumidity ? node.Humidity : 0f,
                    LedState = node.LedState,
                    PumpState = node.PumpState,
                    ActiveSensors = string.Join(",", active),
                    System = node.System,
                    FirmwareVersion = "2.2.0-sim",
                    MacAddress = node.MacAddress,
                    IpAddress = "127.0.0.1"
                };

                node.HasLastSent = true;
                node.LastSentPh = node.Ph;
                node.LastSentTds = node.Tds;
                node.LastSentTemperature = node.Temperature;
                node.LastSentWaterLevel = node.WaterLevel;
                node.LastSentDo = node.DissolvedOxygen;
                node.LastSentAmbientTemp = node.AmbientTemp;
                node.LastSentHumidity = node.Humidity;
                node.LastSentMoisture = node.Moisture;

                node.TxCount += 1;
                node.LastTelemetryAt = DateTime.UtcNow;
            }
            finally
            {
                node.Gate.Release();
            }

            List<DeviceCommand> pendingCommands;
            try
            {
                using var scope = _scopeFactory.CreateScope();
                var deviceService = scope.ServiceProvider.GetRequiredService<IDeviceService>();
                pendingCommands = await deviceService.RecordSensorDataAsync(dto, "127.0.0.1", isSimulated: true, ct);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Simulator failed to persist telemetry for {DeviceId}", node.DeviceId);
                await EmitLogAsync(node.DeviceId, "ERR", $"Telemetry upload failed: {ex.Message}", ct);
                return;
            }

            await EmitLogAsync(node.DeviceId, "INFO",
                $"[TX #{node.TxCount}] pH={dto.Ph:F2} TDS={dto.Tds:F0}ppm Temp={dto.Temperature:F1}C Lvl={dto.WaterLevel:F0}% Pump={dto.PumpState} LED={dto.LedState}",
                ct);

            if (pendingCommands.Count > 0)
            {
                await ExecuteCommandsBatchAsync(node, pendingCommands, ct);
            }
        }

        private async Task PollAndExecuteCommandsAsync(InternalSimNode node, CancellationToken ct)
        {
            List<DeviceCommand> pendingCommands;
            using (var scope = _scopeFactory.CreateScope())
            {
                var deviceService = scope.ServiceProvider.GetRequiredService<IDeviceService>();
                pendingCommands = await deviceService.GetPendingCommandsAsync(node.DeviceId, ct);
            }

            if (pendingCommands.Count > 0)
            {
                await ExecuteCommandsBatchAsync(node, pendingCommands, ct);
            }
        }

        private async Task ExecuteCommandsBatchAsync(InternalSimNode node, List<DeviceCommand> commands, CancellationToken ct)
        {
            foreach (var cmd in commands)
            {
                bool shouldBreakBatch = await ExecuteSingleCommandAsync(node, cmd, ct);
                if (shouldBreakBatch)
                {
                    break;
                }
            }

            // Push fresh telemetry reflecting updated relay states immediately.
            await PushTelemetryInternalAsync(node, ct);
            await _broadcaster.BroadcastSimulatorNodeUpdatedAsync(ToDto(node), ct);
        }

        private async Task<bool> ExecuteSingleCommandAsync(InternalSimNode node, DeviceCommand cmd, CancellationToken ct)
        {
            string status = "Executed";
            string response = "OK";
            bool triggerRebootDelay = false;

            await EmitLogAsync(node.DeviceId, "CMD", $"[RX CMD #{cmd.Id}] {cmd.CommandType} -> {cmd.CommandValue}", ct);

            await node.Gate.WaitAsync(ct);
            try
            {
                node.RxCommandCount += 1;
                var type = cmd.CommandType.Trim().ToLowerInvariant();
                var val = cmd.CommandValue.Trim();

                switch (type)
                {
                    case "led":
                        if (TryParseOnOff(val, out var ledState))
                        {
                            node.LedState = ledState;
                            response = $"LED set to {node.LedState}";
                        }
                        else
                        {
                            status = "Failed";
                            response = "Invalid LED state (use on/off/1/0)";
                        }
                        break;

                    case "pump":
                        if (TryParseOnOff(val, out var pumpState))
                        {
                            node.PumpRemainingSeconds = 0;
                            if (node.PumpState == "on" && pumpState == "off")
                            {
                                node.PumpSettlingRemainingSeconds = PumpSettlingTailSeconds;
                            }
                            else if (pumpState == "on")
                            {
                                node.PumpSettlingRemainingSeconds = 0;
                            }
                            node.PumpState = pumpState;
                            response = $"Pump set to {node.PumpState}";
                        }
                        else
                        {
                            status = "Failed";
                            response = "Invalid pump state (use on/off/1/0)";
                        }
                        break;

                    case "pump_duration":
                        if (int.TryParse(val, out int seconds) && seconds >= 1 && seconds <= 300)
                        {
                            node.PumpState = "on";
                            node.PumpRemainingSeconds = seconds;
                            node.PumpSettlingRemainingSeconds = 0;
                            response = $"Watering started for {seconds}s";
                        }
                        else
                        {
                            status = "Failed";
                            response = "Duration out of bounds (1-300s)";
                        }
                        break;

                    case "sensor_interval":
                        if (string.Equals(val, "adaptive", StringComparison.OrdinalIgnoreCase) ||
                            (int.TryParse(val, out int parsedInterval) && parsedInterval == 0))
                        {
                            node.SensorIntervalMs = 0;
                            response = "3-gear adaptive telemetry enabled (30s cruise / 2s active)";
                        }
                        else if (int.TryParse(val, out int intervalSec) && intervalSec >= 1 && intervalSec <= 3600)
                        {
                            node.SensorIntervalMs = intervalSec * 1000;
                            response = $"Fixed telemetry interval updated to {intervalSec}s";
                        }
                        else
                        {
                            status = "Failed";
                            response = "Interval must be adaptive/0 or 1-3600s";
                        }
                        break;

                    case "gpio_write":
                        var parts = val.Split(':', 2, StringSplitOptions.TrimEntries);
                        if (parts.Length != 2 || !int.TryParse(parts[0], out int pin))
                        {
                            status = "Failed";
                            response = "Invalid gpio_write payload (expected pin:state)";
                        }
                        else if (!SafeOutputGpios.Contains(pin))
                        {
                            status = "Failed";
                            response = $"GPIO pin {pin} not in safe output whitelist";
                        }
                        else if (!TryParseGpioState(parts[1], out var state))
                        {
                            status = "Failed";
                            response = "Invalid GPIO state (use 0/1/on/off/high/low)";
                        }
                        else
                        {
                            if (pin == 2) node.LedState = state;
                            else if (pin == 26)
                            {
                                node.PumpRemainingSeconds = 0;
                                if (node.PumpState == "on" && state == "off")
                                {
                                    node.PumpSettlingRemainingSeconds = PumpSettlingTailSeconds;
                                }
                                else if (state == "on")
                                {
                                    node.PumpSettlingRemainingSeconds = 0;
                                }
                                node.PumpState = state;
                            }
                            response = $"GPIO {pin} written {state}";
                        }
                        break;

                    case "restart":
                        node.PumpState = "off";
                        node.PumpRemainingSeconds = 0;
                        response = "Virtual ESP32 rebooting";
                        triggerRebootDelay = true;
                        break;

                    default:
                        status = "Failed";
                        response = $"Unknown command '{cmd.CommandType}'";
                        break;
                }
            }
            finally
            {
                node.Gate.Release();
            }

            await EmitLogAsync(node.DeviceId, status == "Executed" ? "RELAY" : "WARN", response, ct);

            using (var scope = _scopeFactory.CreateScope())
            {
                var deviceService = scope.ServiceProvider.GetRequiredService<IDeviceService>();
                await deviceService.ConfirmCommandAsync(new CommandConfirmationDto
                {
                    DeviceId = node.DeviceId,
                    CommandId = cmd.Id,
                    Status = status,
                    Response = response
                }, ct);
            }

            if (triggerRebootDelay)
            {
                await EmitLogAsync(node.DeviceId, "WARN", "Rebooting virtual ESP32 node (2s)...", ct);
                await Task.Delay(TimeSpan.FromSeconds(2), ct);
                await node.Gate.WaitAsync(ct);
                try
                {
                    node.UptimeSeconds = 0;
                    node.LedState = "off";
                    node.PumpState = "off";
                    node.PumpRemainingSeconds = 0;
                }
                finally
                {
                    node.Gate.Release();
                }
                await EmitLogAsync(node.DeviceId, "INFO", "Virtual ESP32 node booted and reconnected.", ct);
                return true;
            }

            return false;
        }

        private async Task EmitLogAsync(string deviceId, string level, string line, CancellationToken ct)
        {
            var entry = AppendLog(deviceId, level, line);
            await _broadcaster.BroadcastSimulatorSerialLogAsync(entry, ct);
        }

        private SimulatorSerialLogDto AppendLog(string deviceId, string level, string line)
        {
            var entry = new SimulatorSerialLogDto
            {
                Id = Interlocked.Increment(ref _logSequence),
                DeviceId = deviceId,
                Timestamp = DateTime.UtcNow,
                Level = level,
                Line = line
            };

            lock (_logLock)
            {
                var queue = _logs.GetOrAdd(deviceId, _ => new LinkedList<SimulatorSerialLogDto>());
                queue.AddLast(entry);
                while (queue.Count > MaxLogsPerDevice)
                {
                    queue.RemoveFirst();
                }
            }

            return entry;
        }

        private static string NormalizeState(string? raw)
        {
            var v = raw?.Trim().ToLowerInvariant();
            return v is "on" or "1" or "high" or "true" ? "on" : "off";
        }

        private static bool TryParseOnOff(string? raw, out string normalized)
        {
            var v = raw?.Trim().ToLowerInvariant();
            if (v is "on" or "1")
            {
                normalized = "on";
                return true;
            }
            if (v is "off" or "0")
            {
                normalized = "off";
                return true;
            }
            normalized = "off";
            return false;
        }

        private static bool TryParseGpioState(string? raw, out string normalized)
        {
            var v = raw?.Trim().ToLowerInvariant();
            if (v is "on" or "1" or "high")
            {
                normalized = "on";
                return true;
            }
            if (v is "off" or "0" or "low")
            {
                normalized = "off";
                return true;
            }
            normalized = "off";
            return false;
        }

        /// <summary>
        /// Inverse DFRobot Gravity Analog TDS cubic conversion: solves for sensor voltage (0-3.3V)
        /// from TDS ppm and water temperature using monotonic bisection.
        /// </summary>
        private static float ComputeGravityTdsVoltage(float tdsPpm, float waterTempC)
        {
            if (tdsPpm <= 0f) return 0f;

            // Match ESP32Firmware.ino: TDS_FACTOR = 0.5, TDS_K_VALUE = 1.0
            double lo = 0.0;
            double hi = 3.5;
            for (int i = 0; i < 32; i++)
            {
                double mid = (lo + hi) * 0.5;
                double computed = (133.42 * mid * mid * mid - 255.86 * mid * mid + 857.39 * mid) * 0.5;
                if (computed < tdsPpm) lo = mid;
                else hi = mid;
            }

            double vComp = (lo + hi) * 0.5;
            double compCoeff = Math.Max(0.1, 1.0 + 0.02 * (waterTempC - 25.0));
            return Math.Clamp((float)(vComp * compCoeff), 0f, AdcReferenceVoltage);
        }

        private static int VoltageToAdcRaw(float voltage)
            => Math.Clamp((int)MathF.Round(voltage / AdcReferenceVoltage * AdcResolution), 0, AdcResolution);

        private static SimulatedNodeStateDto ToDto(InternalSimNode node)
        {
            float tdsTempC = node.EnableWaterTemp ? node.Temperature : 25.0f;
            float tdsVoltage = node.EnableTds ? ComputeGravityTdsVoltage(node.Tds, tdsTempC) : 0f;
            float phVoltage = node.EnablePh ? Math.Clamp(1.65f - (node.Ph - 7.0f) / 3.5f, 0f, AdcReferenceVoltage) : 0f;
            float lvlVoltage = node.EnableWaterLevel ? Math.Clamp(node.WaterLevel / 100f * AdcReferenceVoltage, 0f, AdcReferenceVoltage) : 0f;
            float doVoltage = node.EnableDo ? Math.Clamp(node.DissolvedOxygen * 3.0f / 16.0f, 0f, AdcReferenceVoltage) : 0f;
            float moistVoltage = node.EnableMoisture ? Math.Clamp(node.Moisture / 100f * AdcReferenceVoltage, 0f, AdcReferenceVoltage) : 0f;
            bool pumpHigh = node.PumpState == "on";
            bool ledHigh = node.LedState == "on";
            bool dhtEnabled = node.EnableAmbientTemp || node.EnableHumidity;

            return new SimulatedNodeStateDto
            {
                DeviceId = node.DeviceId,
                Name = node.Name,
                System = node.System,
                IsRunning = node.IsRunning,
                ClosedLoopPhysics = node.ClosedLoopPhysics,
                SensorIntervalMs = node.SensorIntervalMs,
                Ph = node.Ph,
                Tds = node.Tds,
                Temperature = node.Temperature,
                WaterLevel = node.WaterLevel,
                DissolvedOxygen = node.DissolvedOxygen,
                AmbientTemp = node.AmbientTemp,
                Humidity = node.Humidity,
                Moisture = node.Moisture,
                EnablePh = node.EnablePh,
                EnableTds = node.EnableTds,
                EnableWaterTemp = node.EnableWaterTemp,
                EnableWaterLevel = node.EnableWaterLevel,
                EnableDo = node.EnableDo,
                EnableAmbientTemp = node.EnableAmbientTemp,
                EnableHumidity = node.EnableHumidity,
                EnableMoisture = node.EnableMoisture,
                LedState = node.LedState,
                PumpState = node.PumpState,
                PumpRemainingSeconds = node.PumpRemainingSeconds,
                UptimeSeconds = node.UptimeSeconds,
                TxCount = node.TxCount,
                RxCommandCount = node.RxCommandCount,
                LastTelemetryAt = node.LastTelemetryAt,
                Pins = new List<SimulatedPinStateDto>
                {
                    new()
                    {
                        Gpio = 32, Label = "GPIO 32 (ADC1_CH4)", Role = "DFRobot Gravity TDS Probe", Mode = "ADC_INPUT",
                        SensorKey = "tds", Enabled = node.EnableTds, Voltage = MathF.Round(tdsVoltage, 3),
                        AdcRaw = VoltageToAdcRaw(tdsVoltage), DigitalHigh = false,
                        EngineeringValue = node.EnableTds ? node.Tds : 0f, Unit = "ppm"
                    },
                    new()
                    {
                        Gpio = 36, Label = "GPIO 36 (ADC1_CH0)", Role = "Analog pH Probe", Mode = "ADC_INPUT",
                        SensorKey = "ph", Enabled = node.EnablePh, Voltage = MathF.Round(phVoltage, 3),
                        AdcRaw = VoltageToAdcRaw(phVoltage), DigitalHigh = false,
                        EngineeringValue = node.EnablePh ? node.Ph : 0f, Unit = "pH"
                    },
                    new()
                    {
                        Gpio = 34, Label = "GPIO 34 (ADC1_CH6)", Role = "Water Level Sensor", Mode = "ADC_INPUT",
                        SensorKey = "waterLevel", Enabled = node.EnableWaterLevel, Voltage = MathF.Round(lvlVoltage, 3),
                        AdcRaw = VoltageToAdcRaw(lvlVoltage), DigitalHigh = false,
                        EngineeringValue = node.EnableWaterLevel ? node.WaterLevel : 0f, Unit = "%"
                    },
                    new()
                    {
                        Gpio = 35, Label = "GPIO 35 (ADC1_CH7)", Role = "Dissolved Oxygen Probe", Mode = "ADC_INPUT",
                        SensorKey = "dissolvedOxygen", Enabled = node.EnableDo, Voltage = MathF.Round(doVoltage, 3),
                        AdcRaw = VoltageToAdcRaw(doVoltage), DigitalHigh = false,
                        EngineeringValue = node.EnableDo ? node.DissolvedOxygen : 0f, Unit = "mg/L"
                    },
                    new()
                    {
                        Gpio = 33, Label = "GPIO 33 (ADC1_CH5)", Role = "Root Zone Moisture Probe", Mode = "ADC_INPUT",
                        SensorKey = "moisture", Enabled = node.EnableMoisture, Voltage = MathF.Round(moistVoltage, 3),
                        AdcRaw = VoltageToAdcRaw(moistVoltage), DigitalHigh = false,
                        EngineeringValue = node.EnableMoisture ? node.Moisture : 0f, Unit = "%"
                    },
                    new()
                    {
                        Gpio = 4, Label = "GPIO 4 (OneWire)", Role = "DS18B20 Water Temperature", Mode = "DIGITAL_INPUT",
                        SensorKey = "temperature", Enabled = node.EnableWaterTemp, Voltage = node.EnableWaterTemp ? AdcReferenceVoltage : 0f,
                        AdcRaw = 0, DigitalHigh = node.EnableWaterTemp,
                        EngineeringValue = node.EnableWaterTemp ? node.Temperature : 0f, Unit = "°C"
                    },
                    new()
                    {
                        Gpio = 15, Label = "GPIO 15 (DHT22)", Role = "Ambient Temp & Humidity", Mode = "DIGITAL_INPUT",
                        SensorKey = "ambientTemp", Enabled = dhtEnabled, Voltage = dhtEnabled ? AdcReferenceVoltage : 0f,
                        AdcRaw = 0, DigitalHigh = dhtEnabled,
                        EngineeringValue = node.EnableAmbientTemp ? node.AmbientTemp : (node.EnableHumidity ? node.Humidity : 0f),
                        Unit = "°C / %RH"
                    },
                    new()
                    {
                        Gpio = 26, Label = "GPIO 26 (Relay CH1)", Role = "Peristaltic Pump Relay", Mode = "DIGITAL_OUTPUT",
                        SensorKey = null, Enabled = true, Voltage = pumpHigh ? AdcReferenceVoltage : 0f,
                        AdcRaw = pumpHigh ? AdcResolution : 0, DigitalHigh = pumpHigh,
                        EngineeringValue = pumpHigh ? 1f : 0f, Unit = "state"
                    },
                    new()
                    {
                        Gpio = 2, Label = "GPIO 2 (Built-in / Grow LED)", Role = "Status & Grow LED", Mode = "DIGITAL_OUTPUT",
                        SensorKey = null, Enabled = true, Voltage = ledHigh ? AdcReferenceVoltage : 0f,
                        AdcRaw = ledHigh ? AdcResolution : 0, DigitalHigh = ledHigh,
                        EngineeringValue = ledHigh ? 1f : 0f, Unit = "state"
                    }
                }
            };
        }
    }
}
