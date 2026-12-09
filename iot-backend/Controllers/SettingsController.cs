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
        private readonly IRuntimeStateStore _stateStore;
        private readonly IRealtimeBroadcaster _broadcaster;

        public SettingsController(
            IoTDbContext context,
            IRuntimeStateStore stateStore,
            IRealtimeBroadcaster broadcaster)
        {
            _context = context;
            _stateStore = stateStore;
            _broadcaster = broadcaster;
        }

        [HttpGet]
        public async Task<IActionResult> GetSettings(CancellationToken ct)
        {
            var settings = await _stateStore.GetSettingsAsync(ct);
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
                _stateStore.SetSettings(newSettings);
                await _broadcaster.BroadcastSettingsUpdatedAsync(newSettings, ct);
                await _broadcaster.BroadcastStatsUpdatedAsync(await _stateStore.ComputeStatsAsync(ct), ct);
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
            _stateStore.SetSettings(settings);
            await _broadcaster.BroadcastSettingsUpdatedAsync(settings, ct);
            await _broadcaster.BroadcastStatsUpdatedAsync(await _stateStore.ComputeStatsAsync(ct), ct);
            return Ok(settings);
        }
    }
}
