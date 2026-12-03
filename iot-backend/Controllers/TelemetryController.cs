using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using IoTBackend.Data;

namespace IoTBackend.Controllers
{
    [ApiController]
    [Route("api/devices/{deviceId}/telemetry")]
    public class TelemetryController : ControllerBase
    {
        private readonly IoTDbContext _context;

        public TelemetryController(IoTDbContext context)
        {
            _context = context;
        }

        [HttpGet]
        public async Task<IActionResult> GetHistory(string deviceId, [FromQuery] int hours = 24, CancellationToken ct = default)
        {
            var clampedHours = Math.Clamp(hours, 1, 720);
            var cutoff = DateTime.UtcNow.AddHours(-clampedHours);
            var readings = await _context.SensorData
                .AsNoTracking()
                .Where(s => s.DeviceId == deviceId && s.Timestamp >= cutoff)
                .OrderByDescending(s => s.Timestamp)
                .Take(2000)
                .ToListAsync(ct);

            return Ok(readings);
        }

        [HttpGet("latest")]
        public async Task<IActionResult> GetLatest(string deviceId, CancellationToken ct = default)
        {
            var reading = await _context.SensorData
                .AsNoTracking()
                .Where(s => s.DeviceId == deviceId)
                .OrderByDescending(s => s.Timestamp)
                .FirstOrDefaultAsync(ct);

            if (reading == null) return NotFound(new { message = "No telemetry recorded yet" });
            return Ok(reading);
        }
    }
}
