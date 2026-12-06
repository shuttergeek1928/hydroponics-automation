using System;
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
    [Route("api/schedules")]
    public class SchedulesController : ControllerBase
    {
        private readonly IoTDbContext _context;
        private readonly IRealtimeBroadcaster _broadcaster;

        public SchedulesController(IoTDbContext context, IRealtimeBroadcaster broadcaster)
        {
            _context = context;
            _broadcaster = broadcaster;
        }

        [HttpGet]
        public async Task<IActionResult> GetSchedules(CancellationToken ct)
        {
            var schedules = await _context.AutomationSchedules
                .AsNoTracking()
                .OrderBy(s => s.TimeStart)
                .ToListAsync(ct);

            return Ok(schedules);
        }

        [HttpPost]
        public async Task<IActionResult> Create([FromBody] AutomationSchedule schedule, CancellationToken ct)
        {
            if (string.IsNullOrWhiteSpace(schedule.Name) || string.IsNullOrWhiteSpace(schedule.TimeStart))
            {
                return BadRequest(new { message = "Name and TimeStart are required." });
            }

            if (string.IsNullOrWhiteSpace(schedule.Id))
            {
                schedule.Id = $"sch-{Guid.NewGuid():N}"[..12];
            }

            _context.AutomationSchedules.Add(schedule);
            await _context.SaveChangesAsync(ct);
            await BroadcastAllSchedulesAsync(ct);
            return Ok(schedule);
        }

        [HttpPut("{id}")]
        public async Task<IActionResult> Update(string id, [FromBody] AutomationSchedule schedule, CancellationToken ct)
        {
            if (string.IsNullOrWhiteSpace(schedule.Name) || string.IsNullOrWhiteSpace(schedule.TimeStart))
            {
                return BadRequest(new { message = "Name and TimeStart are required." });
            }

            var existing = await _context.AutomationSchedules.FindAsync(new object[] { id }, ct);
            if (existing == null) return NotFound();

            existing.Name = schedule.Name;
            existing.Description = schedule.Description;
            existing.Type = schedule.Type;
            existing.TimeStart = schedule.TimeStart;
            existing.TimeEnd = schedule.TimeEnd;
            existing.Duration = schedule.Duration;
            existing.Active = schedule.Active;
            existing.TargetDevice = schedule.TargetDevice;

            await _context.SaveChangesAsync(ct);
            await BroadcastAllSchedulesAsync(ct);
            return Ok(existing);
        }

        [HttpDelete("{id}")]
        public async Task<IActionResult> Delete(string id, CancellationToken ct)
        {
            var existing = await _context.AutomationSchedules.FindAsync(new object[] { id }, ct);
            if (existing == null) return NotFound();

            _context.AutomationSchedules.Remove(existing);
            await _context.SaveChangesAsync(ct);
            await BroadcastAllSchedulesAsync(ct);
            return NoContent();
        }

        private async Task BroadcastAllSchedulesAsync(CancellationToken ct)
        {
            var all = await _context.AutomationSchedules
                .AsNoTracking()
                .OrderBy(s => s.TimeStart)
                .ToListAsync(ct);

            await _broadcaster.BroadcastSchedulesUpdatedAsync(all, ct);
        }
    }
}
