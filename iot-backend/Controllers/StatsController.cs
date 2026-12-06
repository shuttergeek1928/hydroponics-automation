using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc;
using IoTBackend.Services;

namespace IoTBackend.Controllers
{
    [ApiController]
    [Route("api/stats")]
    public class StatsController : ControllerBase
    {
        private readonly IDeviceService _deviceService;

        public StatsController(IDeviceService deviceService)
        {
            _deviceService = deviceService;
        }

        [HttpGet]
        public async Task<IActionResult> GetStats(CancellationToken ct)
        {
            var stats = await _deviceService.ComputeStatsAsync(ct);
            return Ok(stats);
        }
    }
}
