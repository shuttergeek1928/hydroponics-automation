using System;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc;
using IoTBackend.DTOs;
using IoTBackend.Services;

namespace IoTBackend.Controllers
{
    [ApiController]
    [Route("api/devices")]
    public class DeviceController : ControllerBase
    {
        private readonly IDeviceService _deviceService;

        public DeviceController(IDeviceService deviceService)
        {
            _deviceService = deviceService;
        }

        [HttpGet]
        public async Task<IActionResult> GetAll(CancellationToken ct)
        {
            var devices = await _deviceService.GetAllDevicesAsync(ct);
            return Ok(devices);
        }

        [HttpGet("{deviceId}")]
        public async Task<IActionResult> Get(string deviceId, CancellationToken ct)
        {
            var device = await _deviceService.GetDeviceByIdAsync(deviceId, ct);
            if (device == null) return NotFound();
            return Ok(device);
        }

        [HttpGet("{deviceId}/commands")]
        public async Task<IActionResult> GetCommands(string deviceId, [FromQuery] int limit = 50, CancellationToken ct = default)
        {
            var commands = await _deviceService.GetDeviceCommandsAsync(deviceId, limit, ct);
            return Ok(commands);
        }

        [HttpPost("{deviceId}/commands")]
        public async Task<IActionResult> QueueCommand(string deviceId, [FromBody] CreateCommandDto dto, CancellationToken ct)
        {
            try
            {
                var commands = await _deviceService.QueueCommandAsync(deviceId, dto, ct);
                if (commands.Count == 0)
                {
                    return BadRequest(new { message = "No online devices available to receive broadcast command." });
                }

                return Ok(commands[0]);
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
        }

        [HttpPut("{deviceId}")]
        public async Task<IActionResult> Update(string deviceId, [FromBody] UpdateDeviceDto dto, CancellationToken ct)
        {
            var updated = await _deviceService.UpdateDeviceAsync(deviceId, dto, ct);
            if (updated == null) return NotFound();
            return Ok(updated);
        }

        [HttpDelete("{deviceId}")]
        public async Task<IActionResult> Delete(string deviceId, CancellationToken ct)
        {
            var deleted = await _deviceService.DeleteDeviceAsync(deviceId, ct);
            if (!deleted) return NotFound();
            return NoContent();
        }

    }
}
