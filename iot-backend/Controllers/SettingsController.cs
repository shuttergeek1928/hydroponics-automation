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
    [Route("api/settings")]
    public class SettingsController : ControllerBase
    {
        private readonly IoTDbContext _context;
        private readonly IRealtimeBroadcaster _broadcaster;

        public SettingsController(IoTDbContext context, IRealtimeBroadcaster broadcaster)
        {
            _context = context;
            _broadcaster = broadcaster;
        }

        [HttpGet]
        public async Task<IActionResult> GetSettings(CancellationToken ct)
        {
            var settings = await _context.SystemSettings
                .AsNoTracking()
                .OrderBy(s => s.Id)
                .FirstOrDefaultAsync(ct) ?? new SystemSettings();

            return Ok(settings);
        }

        [HttpPut]
        public async Task<IActionResult> UpdateSettings([FromBody] SystemSettings newSettings, CancellationToken ct)
        {
            if (newSettings.PhMin >= newSettings.PhMax ||
                newSettings.TdsMin >= newSettings.TdsMax ||
                newSettings.TempMin >= newSettings.TempMax ||
                newSettings.HumidityMin >= newSettings.HumidityMax ||
                newSettings.WaterLevelMin < 0f || newSettings.WaterLevelMin > 100f ||
                newSettings.CalibrationTdsFactor <= 0f)
            {
                return BadRequest(new { message = "Invalid threshold or calibration ranges." });
            }

            var settings = await _context.SystemSettings.OrderBy(s => s.Id).FirstOrDefaultAsync(ct);

            if (settings == null)
            {
                newSettings.Id = 0;
                _context.SystemSettings.Add(newSettings);
                await _context.SaveChangesAsync(ct);
                await _broadcaster.BroadcastSettingsUpdatedAsync(newSettings, ct);
                return Ok(newSettings);
            }

            settings.BackendUrl = newSettings.BackendUrl;
            settings.UseMock = newSettings.UseMock;
            settings.CalibrationPhOffset = newSettings.CalibrationPhOffset;
            settings.CalibrationTdsFactor = newSettings.CalibrationTdsFactor;
            settings.PhMin = newSettings.PhMin;
            settings.PhMax = newSettings.PhMax;
            settings.TdsMin = newSettings.TdsMin;
            settings.TdsMax = newSettings.TdsMax;
            settings.TempMin = newSettings.TempMin;
            settings.TempMax = newSettings.TempMax;
            settings.WaterLevelMin = newSettings.WaterLevelMin;
            settings.HumidityMin = newSettings.HumidityMin;
            settings.HumidityMax = newSettings.HumidityMax;

            await _context.SaveChangesAsync(ct);
            await _broadcaster.BroadcastSettingsUpdatedAsync(settings, ct);
            return Ok(settings);
        }

        private static string? Validate(SystemSettings s)
        {
            if (s.PhMin >= s.PhMax) return "pH minimum must be lower than maximum.";
            if (s.TdsMin >= s.TdsMax) return "TDS minimum must be lower than maximum.";
            if (s.TempMin >= s.TempMax) return "Temperature minimum must be lower than maximum.";
            if (s.HumidityMin > s.HumidityMax) return "Humidity minimum must not exceed maximum.";
            if (s.PhMin < 0 || s.PhMax > 14) return "pH thresholds must be within 0-14.";
            if (s.CalibrationTdsFactor <= 0) return "TDS calibration factor must be greater than 0.";
            return null;
        }
    }
}
