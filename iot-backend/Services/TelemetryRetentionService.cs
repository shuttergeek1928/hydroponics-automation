using System;
using System.Collections.Concurrent;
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
    public interface ITelemetryRollupService
    {
        void RecordForPersistence(SensorData reading);
        void DiscardDeviceBuffer(string deviceId);
        Task FlushAllAsync(CancellationToken ct = default);
    }

    /// <summary>
    /// Edge-style telemetry persistence &amp; tiered retention engine:
    ///   1. Buffers incoming 2s telemetry in memory per device and flushes 1 averaged row per minute
    ///      (reducing SQL write transactions by ~30x while keeping live 2s SignalR streaming).
    ///   2. Maintains 1-minute resolution for 30 days (compacting any legacy sub-minute bursts).
    ///   3. Downsamples data older than 30 days into 1-hour averages retained for 365 days (1 year).
    ///   4. Purges telemetry older than 365 days.
    ///   5. Performs zero SQL queries when idle so serverless databases can auto-pause cleanly.
    /// </summary>
    public sealed class TelemetryRetentionService : BackgroundService, ITelemetryRollupService
    {
        private const int CompactionBatchBuckets = 300;

        private sealed class MinuteAccumulator
        {
            public required string DeviceId { get; init; }
            public required DateTime MinuteUtc { get; init; }
            public int Count;
            public double SumMoisture;
            public double SumTemperature;
            public double SumPh;
            public double SumTds;
            public double SumWaterLevel;
            public double SumDissolvedOxygen;
            public double SumAmbientTemp;
            public double SumHumidity;
            public string LedState = "off";
            public string PumpState = "off";
            public string ActiveSensors = string.Empty;
            public DateTime LastReceivedAt;

            public SensorData ToSensorData()
            {
                int n = Math.Max(1, Count);
                return new SensorData
                {
                    DeviceId = DeviceId,
                    SensorValue = MathF.Round((float)(SumMoisture / n), 2),
                    Temperature = MathF.Round((float)(SumTemperature / n), 2),
                    Ph = MathF.Round((float)(SumPh / n), 3),
                    Tds = MathF.Round((float)(SumTds / n), 2),
                    WaterLevel = MathF.Round((float)(SumWaterLevel / n), 2),
                    DissolvedOxygen = MathF.Round((float)(SumDissolvedOxygen / n), 2),
                    AmbientTemp = MathF.Round((float)(SumAmbientTemp / n), 2),
                    Humidity = MathF.Round((float)(SumHumidity / n), 2),
                    LedState = LedState,
                    PumpState = PumpState,
                    ActiveSensors = ActiveSensors,
                    Timestamp = MinuteUtc,
                    ReceivedAt = LastReceivedAt
                };
            }
        }

        private sealed class BucketSummary
        {
            public required string DeviceId { get; init; }
            public required DateTime BucketStart { get; init; }
            public required DateTime BucketEnd { get; init; }
            public required int MaxId { get; init; }
            public required SensorData Replacement { get; init; }
        }

        private readonly IServiceScopeFactory _scopeFactory;
        private readonly IRuntimeStateStore _stateStore;
        private readonly IConfiguration _configuration;
        private readonly ILogger<TelemetryRetentionService> _logger;

        private readonly object _bufferLock = new();
        private readonly Dictionary<string, MinuteAccumulator> _activeBuckets = new(StringComparer.OrdinalIgnoreCase);
        private readonly List<MinuteAccumulator> _completedBuckets = new();
        private readonly SemaphoreSlim _flushLock = new(1, 1);

        private volatile bool _hasPendingCompactionWork = true; // Run one check after startup, then only after writes
        private DateTime _lastCompactionUtc = DateTime.MinValue;

        public TelemetryRetentionService(
            IServiceScopeFactory scopeFactory,
            IRuntimeStateStore stateStore,
            IConfiguration configuration,
            ILogger<TelemetryRetentionService> logger)
        {
            _scopeFactory = scopeFactory;
            _stateStore = stateStore;
            _configuration = configuration;
            _logger = logger;
        }

        public void RecordForPersistence(SensorData reading)
        {
            var ts = reading.Timestamp.Kind == DateTimeKind.Utc
                ? reading.Timestamp
                : reading.Timestamp.ToUniversalTime();
            var minuteUtc = new DateTime(ts.Year, ts.Month, ts.Day, ts.Hour, ts.Minute, 0, DateTimeKind.Utc);

            lock (_bufferLock)
            {
                if (!_activeBuckets.TryGetValue(reading.DeviceId, out var acc) || acc.MinuteUtc != minuteUtc)
                {
                    if (acc != null)
                    {
                        _completedBuckets.Add(acc);
                    }

                    acc = new MinuteAccumulator
                    {
                        DeviceId = reading.DeviceId,
                        MinuteUtc = minuteUtc
                    };
                    _activeBuckets[reading.DeviceId] = acc;
                }

                acc.Count += 1;
                acc.SumMoisture += reading.SensorValue;
                acc.SumTemperature += reading.Temperature;
                acc.SumPh += reading.Ph;
                acc.SumTds += reading.Tds;
                acc.SumWaterLevel += reading.WaterLevel;
                acc.SumDissolvedOxygen += reading.DissolvedOxygen;
                acc.SumAmbientTemp += reading.AmbientTemp;
                acc.SumHumidity += reading.Humidity;
                acc.LedState = reading.LedState;
                acc.PumpState = reading.PumpState;
                if (!string.IsNullOrWhiteSpace(reading.ActiveSensors))
                {
                    acc.ActiveSensors = reading.ActiveSensors;
                }
                acc.LastReceivedAt = reading.ReceivedAt;
            }
        }

        public void DiscardDeviceBuffer(string deviceId)
        {
            var normalized = deviceId.Trim();
            lock (_bufferLock)
            {
                _activeBuckets.Remove(normalized);
                _completedBuckets.RemoveAll(b => string.Equals(b.DeviceId, normalized, StringComparison.OrdinalIgnoreCase));
            }
        }

        public Task FlushAllAsync(CancellationToken ct = default)
            => FlushBucketsInternalAsync(includeCurrentMinute: true, ct);

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            int flushSeconds = Math.Clamp(_configuration.GetValue("TelemetryRetention:FlushIntervalSeconds", 60), 10, 3600);
            int compactionMinutes = Math.Clamp(_configuration.GetValue("TelemetryRetention:CompactionIntervalMinutes", 60), 5, 1440);

            using var timer = new PeriodicTimer(TimeSpan.FromSeconds(flushSeconds));

            while (!stoppingToken.IsCancellationRequested)
            {
                if (!await timer.WaitForNextTickAsync(stoppingToken))
                {
                    break;
                }

                try
                {
                    await FlushBucketsInternalAsync(includeCurrentMinute: false, stoppingToken);

                    var now = DateTime.UtcNow;
                    if (_hasPendingCompactionWork &&
                        (now - _lastCompactionUtc) >= TimeSpan.FromMinutes(compactionMinutes))
                    {
                        bool moreBacklog = await RunRetentionCompactionPassAsync(stoppingToken);
                        if (!moreBacklog)
                        {
                            _hasPendingCompactionWork = false;
                            _lastCompactionUtc = now;
                        }
                        else
                        {
                            // Continue draining pre-existing backlog gently on the next tick without waiting an hour.
                            _hasPendingCompactionWork = true;
                        }
                    }
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "TelemetryRetentionService background cycle failed");
                }
            }
        }

        public override async Task StopAsync(CancellationToken cancellationToken)
        {
            await base.StopAsync(cancellationToken);

            try
            {
                await FlushBucketsInternalAsync(includeCurrentMinute: true, cancellationToken);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Failed to flush remaining telemetry rollup buckets during shutdown");
            }
        }

        private async Task FlushBucketsInternalAsync(bool includeCurrentMinute, CancellationToken ct)
        {
            List<MinuteAccumulator> toFlush;
            var now = DateTime.UtcNow;
            var currentMinuteUtc = new DateTime(now.Year, now.Month, now.Day, now.Hour, now.Minute, 0, DateTimeKind.Utc);

            lock (_bufferLock)
            {
                if (_completedBuckets.Count == 0 && _activeBuckets.Count == 0)
                {
                    return; // Zero SQL activity when idle
                }

                toFlush = new List<MinuteAccumulator>(_completedBuckets.Count + _activeBuckets.Count);
                if (_completedBuckets.Count > 0)
                {
                    toFlush.AddRange(_completedBuckets);
                    _completedBuckets.Clear();
                }

                if (includeCurrentMinute)
                {
                    toFlush.AddRange(_activeBuckets.Values);
                    _activeBuckets.Clear();
                }
                else
                {
                    var expiredKeys = _activeBuckets
                        .Where(kvp => kvp.Value.MinuteUtc < currentMinuteUtc)
                        .Select(kvp => kvp.Key)
                        .ToList();

                    foreach (var key in expiredKeys)
                    {
                        toFlush.Add(_activeBuckets[key]);
                        _activeBuckets.Remove(key);
                    }
                }
            }

            if (toFlush.Count == 0) return;

            await _flushLock.WaitAsync(ct);
            try
            {
                var rows = new List<SensorData>(toFlush.Count);
                foreach (var bucket in toFlush)
                {
                    if (await _stateStore.DeviceExistsAsync(bucket.DeviceId, ct))
                    {
                        rows.Add(bucket.ToSensorData());
                    }
                }

                if (rows.Count == 0) return;

                using var scope = _scopeFactory.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<IoTDbContext>();
                db.SensorData.AddRange(rows);
                await db.SaveChangesAsync(ct);

                _hasPendingCompactionWork = true;
            }
            catch
            {
                // Re-queue buckets on transient DB error so no minute rollup is lost.
                lock (_bufferLock)
                {
                    _completedBuckets.AddRange(toFlush);
                }
                throw;
            }
            finally
            {
                _flushLock.Release();
            }
        }

        private async Task<bool> RunRetentionCompactionPassAsync(CancellationToken ct)
        {
            int minuteDays = Math.Clamp(_configuration.GetValue("TelemetryRetention:MinuteResolutionDays", 30), 1, 365);
            int hourlyDays = Math.Clamp(_configuration.GetValue("TelemetryRetention:HourlyResolutionDays", 365), minuteDays + 1, 3650);

            var now = DateTime.UtcNow;
            var rawGraceCutoff = new DateTime(now.Year, now.Month, now.Day, now.Hour, now.Minute, 0, DateTimeKind.Utc).AddMinutes(-5);
            var minuteCutoff = new DateTime(now.Year, now.Month, now.Day, now.Hour, 0, 0, DateTimeKind.Utc).AddDays(-minuteDays);
            var expireCutoff = new DateTime(now.Year, now.Month, now.Day, 0, 0, 0, DateTimeKind.Utc).AddDays(-hourlyDays);

            using var scope = _scopeFactory.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<IoTDbContext>();

            // 1. Purge telemetry older than 1 year (365 days)
            int expiredDeleted = await db.SensorData
                .Where(s => s.Timestamp < expireCutoff)
                .ExecuteDeleteAsync(ct);

            // 2. Downsample 30-day..365-day window from 1-minute rows into 1-hour averages
            var hourlyGroups = await db.SensorData
                .AsNoTracking()
                .Where(s => s.Timestamp >= expireCutoff && s.Timestamp < minuteCutoff)
                .GroupBy(s => new
                {
                    s.DeviceId,
                    s.Timestamp.Year,
                    s.Timestamp.Month,
                    s.Timestamp.Day,
                    s.Timestamp.Hour
                })
                .Where(g => g.Count() > 1)
                .OrderBy(g => g.Key.Year)
                .ThenBy(g => g.Key.Month)
                .ThenBy(g => g.Key.Day)
                .ThenBy(g => g.Key.Hour)
                .Take(CompactionBatchBuckets)
                .Select(g => new
                {
                    g.Key.DeviceId,
                    g.Key.Year,
                    g.Key.Month,
                    g.Key.Day,
                    g.Key.Hour,
                    MaxId = g.Max(x => x.Id),
                    Moisture = g.Average(x => x.SensorValue),
                    Temperature = g.Average(x => x.Temperature),
                    Ph = g.Average(x => x.Ph),
                    Tds = g.Average(x => x.Tds),
                    WaterLevel = g.Average(x => x.WaterLevel),
                    DissolvedOxygen = g.Average(x => x.DissolvedOxygen),
                    AmbientTemp = g.Average(x => x.AmbientTemp),
                    Humidity = g.Average(x => x.Humidity),
                    LedState = g.Max(x => x.LedState),
                    PumpState = g.Max(x => x.PumpState),
                    ActiveSensors = g.Max(x => x.ActiveSensors)
                })
                .ToListAsync(ct);

            int hourlyCompacted = 0;
            if (hourlyGroups.Count > 0)
            {
                var summaries = hourlyGroups.Select(g =>
                {
                    var start = new DateTime(g.Year, g.Month, g.Day, g.Hour, 0, 0, DateTimeKind.Utc);
                    return new BucketSummary
                    {
                        DeviceId = g.DeviceId,
                        BucketStart = start,
                        BucketEnd = start.AddHours(1),
                        MaxId = g.MaxId,
                        Replacement = new SensorData
                        {
                            DeviceId = g.DeviceId,
                            SensorValue = MathF.Round(g.Moisture, 2),
                            Temperature = MathF.Round(g.Temperature, 2),
                            Ph = MathF.Round(g.Ph, 3),
                            Tds = MathF.Round(g.Tds, 2),
                            WaterLevel = MathF.Round(g.WaterLevel, 2),
                            DissolvedOxygen = MathF.Round(g.DissolvedOxygen, 2),
                            AmbientTemp = MathF.Round(g.AmbientTemp, 2),
                            Humidity = MathF.Round(g.Humidity, 2),
                            LedState = g.LedState ?? "off",
                            PumpState = g.PumpState ?? "off",
                            ActiveSensors = g.ActiveSensors ?? string.Empty,
                            Timestamp = start,
                            ReceivedAt = start
                        }
                    };
                }).ToList();

                hourlyCompacted = await ReplaceBucketsAsync(db, summaries, ct);
            }

            // 3. Compact any legacy sub-minute rows within the 30-day window (>5 min old) into 1-minute averages
            var minuteGroups = await db.SensorData
                .AsNoTracking()
                .Where(s => s.Timestamp >= minuteCutoff && s.Timestamp < rawGraceCutoff)
                .GroupBy(s => new
                {
                    s.DeviceId,
                    s.Timestamp.Year,
                    s.Timestamp.Month,
                    s.Timestamp.Day,
                    s.Timestamp.Hour,
                    s.Timestamp.Minute
                })
                .Where(g => g.Count() > 1)
                .OrderBy(g => g.Key.Year)
                .ThenBy(g => g.Key.Month)
                .ThenBy(g => g.Key.Day)
                .ThenBy(g => g.Key.Hour)
                .ThenBy(g => g.Key.Minute)
                .Take(CompactionBatchBuckets)
                .Select(g => new
                {
                    g.Key.DeviceId,
                    g.Key.Year,
                    g.Key.Month,
                    g.Key.Day,
                    g.Key.Hour,
                    g.Key.Minute,
                    MaxId = g.Max(x => x.Id),
                    Moisture = g.Average(x => x.SensorValue),
                    Temperature = g.Average(x => x.Temperature),
                    Ph = g.Average(x => x.Ph),
                    Tds = g.Average(x => x.Tds),
                    WaterLevel = g.Average(x => x.WaterLevel),
                    DissolvedOxygen = g.Average(x => x.DissolvedOxygen),
                    AmbientTemp = g.Average(x => x.AmbientTemp),
                    Humidity = g.Average(x => x.Humidity),
                    LedState = g.Max(x => x.LedState),
                    PumpState = g.Max(x => x.PumpState),
                    ActiveSensors = g.Max(x => x.ActiveSensors)
                })
                .ToListAsync(ct);

            int minuteCompacted = 0;
            if (minuteGroups.Count > 0)
            {
                var summaries = minuteGroups.Select(g =>
                {
                    var start = new DateTime(g.Year, g.Month, g.Day, g.Hour, g.Minute, 0, DateTimeKind.Utc);
                    return new BucketSummary
                    {
                        DeviceId = g.DeviceId,
                        BucketStart = start,
                        BucketEnd = start.AddMinutes(1),
                        MaxId = g.MaxId,
                        Replacement = new SensorData
                        {
                            DeviceId = g.DeviceId,
                            SensorValue = MathF.Round(g.Moisture, 2),
                            Temperature = MathF.Round(g.Temperature, 2),
                            Ph = MathF.Round(g.Ph, 3),
                            Tds = MathF.Round(g.Tds, 2),
                            WaterLevel = MathF.Round(g.WaterLevel, 2),
                            DissolvedOxygen = MathF.Round(g.DissolvedOxygen, 2),
                            AmbientTemp = MathF.Round(g.AmbientTemp, 2),
                            Humidity = MathF.Round(g.Humidity, 2),
                            LedState = g.LedState ?? "off",
                            PumpState = g.PumpState ?? "off",
                            ActiveSensors = g.ActiveSensors ?? string.Empty,
                            Timestamp = start,
                            ReceivedAt = start
                        }
                    };
                }).ToList();

                minuteCompacted = await ReplaceBucketsAsync(db, summaries, ct);
            }

            if (expiredDeleted > 0 || hourlyCompacted > 0 || minuteCompacted > 0)
            {
                _logger.LogInformation(
                    "Telemetry retention pass completed: {Expired} expired (> {HourlyDays}d) row(s) purged, {HourlyRemoved} row(s) compacted into {HourlyBuckets} hourly bucket(s), {MinuteRemoved} sub-minute row(s) compacted into {MinuteBuckets} minute bucket(s).",
                    expiredDeleted,
                    hourlyDays,
                    hourlyCompacted,
                    hourlyGroups.Count,
                    minuteCompacted,
                    minuteGroups.Count);
            }

            return hourlyGroups.Count >= CompactionBatchBuckets || minuteGroups.Count >= CompactionBatchBuckets;
        }

        private static async Task<int> ReplaceBucketsAsync(
            IoTDbContext db,
            List<BucketSummary> summaries,
            CancellationToken ct)
        {
            int overallMaxId = summaries.Max(s => s.MaxId);

            // Insert aggregated replacement rows first; SQL IDENTITY assigns Id > overallMaxId.
            db.SensorData.AddRange(summaries.Select(s => s.Replacement));
            await db.SaveChangesAsync(ct);

            // Coalesce contiguous buckets per device into minimal indexed range DELETE statements.
            int totalDeleted = 0;
            foreach (var deviceGroup in summaries.GroupBy(s => s.DeviceId, StringComparer.OrdinalIgnoreCase))
            {
                var ordered = deviceGroup.OrderBy(s => s.BucketStart).ToList();
                var deviceId = ordered[0].DeviceId;
                var spanStart = ordered[0].BucketStart;
                var spanEnd = ordered[0].BucketEnd;

                for (int i = 1; i < ordered.Count; i++)
                {
                    if (ordered[i].BucketStart == spanEnd)
                    {
                        spanEnd = ordered[i].BucketEnd;
                    }
                    else
                    {
                        totalDeleted += await db.SensorData
                            .Where(s => s.DeviceId == deviceId
                                     && s.Timestamp >= spanStart
                                     && s.Timestamp < spanEnd
                                     && s.Id <= overallMaxId)
                            .ExecuteDeleteAsync(ct);

                        spanStart = ordered[i].BucketStart;
                        spanEnd = ordered[i].BucketEnd;
                    }
                }

                totalDeleted += await db.SensorData
                    .Where(s => s.DeviceId == deviceId
                             && s.Timestamp >= spanStart
                             && s.Timestamp < spanEnd
                             && s.Id <= overallMaxId)
                    .ExecuteDeleteAsync(ct);
            }

            return totalDeleted;
        }
    }
}
