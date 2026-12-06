using System;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using IoTBackend.Data;
using IoTBackend.DTOs;
using IoTBackend.Models;
using IoTBackend.Services;

namespace IoTBackend.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    public class CircuitController : ControllerBase
    {
        private readonly IoTDbContext _context;
        private readonly IRealtimeBroadcaster _broadcaster;

        public CircuitController(IoTDbContext context, IRealtimeBroadcaster broadcaster)
        {
            _context = context;
            _broadcaster = broadcaster;
        }

        [HttpGet("{deviceId}")]
        public async Task<IActionResult> GetCircuitLayout(string deviceId, CancellationToken ct)
        {
            var layout = await _context.CircuitLayouts
                .AsNoTracking()
                .FirstOrDefaultAsync(c => c.DeviceId == deviceId, ct);

            if (layout == null)
            {
                return NotFound(new { message = $"No circuit layout saved for device '{deviceId}'." });
            }

            return Ok(new CircuitLayoutDto
            {
                DeviceId = layout.DeviceId,
                ComponentsJson = layout.ComponentsJson,
                WiresJson = layout.WiresJson,
                UpdatedAt = layout.UpdatedAt
            });
        }

        [HttpPost("{deviceId}")]
        public async Task<IActionResult> SaveCircuitLayout(string deviceId, [FromBody] CircuitLayoutDto dto, CancellationToken ct)
        {
            var now = DateTime.UtcNow;
            var existing = await _context.CircuitLayouts
                .FirstOrDefaultAsync(c => c.DeviceId == deviceId, ct);

            if (existing == null)
            {
                existing = new CircuitLayout
                {
                    DeviceId = deviceId,
                    ComponentsJson = dto.ComponentsJson ?? "[]",
                    WiresJson = dto.WiresJson ?? "[]",
                    UpdatedAt = now
                };
                _context.CircuitLayouts.Add(existing);
            }
            else
            {
                existing.ComponentsJson = dto.ComponentsJson ?? "[]";
                existing.WiresJson = dto.WiresJson ?? "[]";
                existing.UpdatedAt = now;
            }

            await _context.SaveChangesAsync(ct);

            var result = new CircuitLayoutDto
            {
                DeviceId = existing.DeviceId,
                ComponentsJson = existing.ComponentsJson,
                WiresJson = existing.WiresJson,
                UpdatedAt = existing.UpdatedAt
            };

            await _broadcaster.BroadcastCircuitUpdatedAsync(result, ct);
            return Ok(result);
        }
    }
}
