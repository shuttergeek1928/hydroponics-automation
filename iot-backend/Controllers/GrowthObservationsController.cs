using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using IoTBackend.Data;
using IoTBackend.Models;

namespace IoTBackend.Controllers
{
    [ApiController]
    [Route("api/growth")]
    public class GrowthObservationsController : ControllerBase
    {
        private readonly IoTDbContext _context;

        public GrowthObservationsController(IoTDbContext context)
        {
            _context = context;
        }

        [HttpGet]
        public async Task<IActionResult> GetObservations(CancellationToken ct)
        {
            var observations = await _context.GrowthObservations
                .AsNoTracking()
                .OrderByDescending(o => o.Date)
                .ThenByDescending(o => o.CreatedAt)
                .ToListAsync(ct);

            return Ok(observations);
        }

        [HttpPost]
        public async Task<IActionResult> Create([FromBody] GrowthObservation observation, CancellationToken ct)
        {
            if (string.IsNullOrWhiteSpace(observation.Id))
            {
                observation.Id = $"obs-{Guid.NewGuid():N}"[..12];
            }

            observation.CreatedAt = DateTime.UtcNow;

            _context.GrowthObservations.Add(observation);
            await _context.SaveChangesAsync(ct);
            return Ok(observation);
        }

        [HttpDelete("{id}")]
        public async Task<IActionResult> Delete(string id, CancellationToken ct)
        {
            var existing = await _context.GrowthObservations.FindAsync(new object[] { id }, ct);
            if (existing == null)
            {
                return NotFound();
            }

            _context.GrowthObservations.Remove(existing);
            await _context.SaveChangesAsync(ct);
            return NoContent();
        }
    }
}
