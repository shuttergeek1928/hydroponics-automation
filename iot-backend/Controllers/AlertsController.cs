using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using IoTBackend.Data;
using IoTBackend.Services;

namespace IoTBackend.Controllers
{
    [ApiController]
    [Route("api/alerts")]
    public class AlertsController : ControllerBase
    {
        private readonly IoTDbContext _context;
        private readonly IRealtimeBroadcaster _broadcaster;
        private readonly IDeviceService _deviceService;

        public AlertsController(
            IoTDbContext context,
            IRealtimeBroadcaster broadcaster,
            IDeviceService deviceService)
        {
            _context = context;
            _broadcaster = broadcaster;
            _deviceService = deviceService;
        }

        [HttpGet]
        public async Task<IActionResult> GetAlerts(CancellationToken ct)
        {
            var alerts = await _context.AlertLogs
                .AsNoTracking()
                .OrderByDescending(a => a.Timestamp)
                .ToListAsync(ct);

            return Ok(alerts);
        }

        [HttpPost("{id}/resolve")]
        public async Task<IActionResult> Resolve(string id, CancellationToken ct)
        {
            var alert = await _context.AlertLogs.FindAsync(new object[] { id }, ct);
            if (alert == null) return NotFound();

            alert.Resolved = true;
            alert.ResolvedAt = DateTime.UtcNow;
            await _context.SaveChangesAsync(ct);

            await _broadcaster.BroadcastAlertUpdatedAsync(alert, ct);
            await _broadcaster.BroadcastStatsUpdatedAsync(await _deviceService.ComputeStatsAsync(ct), ct);
            return Ok(alert);
        }

        [HttpDelete("resolved")]
        public async Task<IActionResult> ClearResolved(CancellationToken ct)
        {
            var resolved = await _context.AlertLogs.Where(a => a.Resolved).ToListAsync(ct);
            if (resolved.Count > 0)
            {
                _context.AlertLogs.RemoveRange(resolved);
                await _context.SaveChangesAsync(ct);
                await _broadcaster.BroadcastAlertsClearedAsync(ct);
                await _broadcaster.BroadcastStatsUpdatedAsync(await _deviceService.ComputeStatsAsync(ct), ct);
            }

            return Ok(new { cleared = resolved.Count });
        }
    }
}
