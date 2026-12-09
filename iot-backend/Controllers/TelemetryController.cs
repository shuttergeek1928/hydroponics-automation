using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using IoTBackend.Data;
using IoTBackend.Models;
using IoTBackend.Services;

namespace IoTBackend.Controllers
{
    [ApiController]
    [Route("api/devices/{deviceId}/telemetry")]
    public class TelemetryController : ControllerBase
    {
        private const int MaxChartPoints = 2000;
        private readonly IoTDbContext _context;
        private readonly IRuntimeStateStore _stateStore;

        public TelemetryController(IoTDbContext context, IRuntimeStateStore stateStore)
        {
            _context = context;
            _stateStore = stateStore;
        }

        [HttpGet]
        public async Task<IActionResult> GetHistory(string deviceId, [FromQuery] int hours = 24, CancellationToken ct = default)
        {
            var normalizedId = deviceId.Trim();
            // Support queries from 1 hour up to 1 full year (8760 hours) matching the 1-year retention policy
            var clampedHours = Math.Clamp(hours, 1, 8760);
            var cutoff = DateTime.UtcNow.AddHours(-clampedHours);

            List<SensorData> readings;

            if (clampedHours <= 33)
            {
                // Up to ~33h of 1-minute data fits directly within MaxChartPoints (2000 rows)
                readings = await _context.SensorData
                    .AsNoTracking()
                    .Where(s => s.DeviceId == normalizedId && s.Timestamp >= cutoff)
                    .OrderByDescending(s => s.Timestamp)
                    .Take(MaxChartPoints)
                    .ToListAsync(ct);
            }
            else
            {
                // For multi-day / 30-day / 1-year queries, sample evenly across the full window if row count > 2000
                var allWindow = await _context.SensorData
                    .AsNoTracking()
                    .Where(s => s.DeviceId == normalizedId && s.Timestamp >= cutoff)
                    .OrderByDescending(s => s.Timestamp)
                    .ToListAsync(ct);

                if (allWindow.Count <= MaxChartPoints)
                {
                    readings = allWindow;
                }
                else
                {
                    readings = new List<SensorData>(MaxChartPoints);
                    double step = (double)(allWindow.Count - 1) / (MaxChartPoints - 1);
                    for (int i = 0; i < MaxChartPoints; i++)
                    {
                        int idx = Math.Min(allWindow.Count - 1, (int)Math.Round(i * step));
                        readings.Add(allWindow[idx]);
                    }
                }
            }

            // Include the latest live reading in memory if newer than the last flushed 1-minute DB row
            var liveLatest = await _stateStore.GetLatestReadingAsync(normalizedId, ct);
            if (liveLatest != null && liveLatest.Timestamp >= cutoff)
            {
                if (readings.Count == 0 || liveLatest.Timestamp > readings[0].Timestamp)
                {
                    readings.Insert(0, liveLatest);
                    if (readings.Count > MaxChartPoints)
                    {
                        readings.RemoveAt(readings.Count - 1);
                    }
                }
            }

            return Ok(readings);
        }

        [HttpGet("latest")]
        public async Task<IActionResult> GetLatest(string deviceId, CancellationToken ct = default)
        {
            var normalizedId = deviceId.Trim();
            var reading = await _stateStore.GetLatestReadingAsync(normalizedId, ct);

            if (reading == null)
            {
                reading = await _context.SensorData
                    .AsNoTracking()
                    .Where(s => s.DeviceId == normalizedId)
                    .OrderByDescending(s => s.Timestamp)
                    .FirstOrDefaultAsync(ct);
            }

            if (reading == null) return NotFound(new { message = "No telemetry recorded yet" });
            return Ok(reading);
        }
    }
}
