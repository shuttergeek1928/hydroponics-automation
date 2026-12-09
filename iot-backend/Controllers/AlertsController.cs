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
        private readonly IRuntimeStateStore _stateStore;
        private readonly IRealtimeBroadcaster _broadcaster;

        public AlertsController(
            IoTDbContext context,
            IRuntimeStateStore stateStore,
            IRealtimeBroadcaster broadcaster)
        {
            _context = context;
            _stateStore = stateStore;
            _broadcaster = broadcaster;
        }

        [HttpGet]
        public async Task<IActionResult> GetAlerts(CancellationToken ct)
        {
            var alerts = await _context.AlertLogs
                .AsNoTracking()
                .OrderByDescending(a => a.Timestamp)
                .Take(500)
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

            _stateStore.MarkAlertResolved(alert.Id);
            await _broadcaster.BroadcastAlertUpdatedAsync(alert, ct);
            await _broadcaster.BroadcastStatsUpdatedAsync(await _stateStore.ComputeStatsAsync(ct), ct);
            return Ok(alert);
        }

        [HttpDelete("resolved")]
        public async Task<IActionResult> ClearResolved(CancellationToken ct)
        {
            int cleared = await _context.AlertLogs
                .Where(a => a.Resolved)
                .ExecuteDeleteAsync(ct);

            if (cleared > 0)
            {
                await _broadcaster.BroadcastAlertsClearedAsync(ct);
                await _broadcaster.BroadcastStatsUpdatedAsync(await _stateStore.ComputeStatsAsync(ct), ct);
            }

            return Ok(new { cleared });
        }
    }
}
