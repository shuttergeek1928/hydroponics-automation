using System;
using System.Globalization;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using IoTBackend.Data;
using IoTBackend.DTOs;
using IoTBackend.Services;

namespace IoTBackend.Controllers
{
    [ApiController]
    [Route("api")]
    public class HardwareController : ControllerBase
    {
        private readonly IDeviceService _deviceService;
        private readonly IoTDbContext _context;
        private readonly IRuntimeStateStore _stateStore;
        private readonly IRealtimeBroadcaster _broadcaster;
        private readonly IDeviceAuthenticator _auth;

        public HardwareController(
            IDeviceService deviceService,
            IoTDbContext context,
            IRuntimeStateStore stateStore,
            IRealtimeBroadcaster broadcaster,
            IDeviceAuthenticator auth)
        {
            _auth = auth;
            _deviceService = deviceService;
            _context = context;
            _stateStore = stateStore;
            _broadcaster = broadcaster;
        }

        [HttpPost("sensor-data")]
        public async Task<IActionResult> PostSensorData(CancellationToken ct)
        {
            SensorDataDto? dto;
            try
            {
                dto = await BindSensorDataAsync(ct);
            }
            catch (JsonException ex)
            {
                return BadRequest(new { message = $"Invalid JSON payload: {ex.Message}" });
            }

            if (dto == null || string.IsNullOrWhiteSpace(dto.DeviceId))
            {
                return BadRequest(new { message = "device_id is required" });
            }

            if (!IsDeviceAuthorized(dto.DeviceId)) return Unauthorized();

            var callerIp = HttpContext.Connection.RemoteIpAddress?.ToString();
            var commands = await _deviceService.RecordSensorDataAsync(dto, callerIp, isSimulated: false, ct);
            return Ok(commands);
        }

        [HttpGet("commands")]
        public async Task<IActionResult> GetCommands([FromQuery] string? device_id, CancellationToken ct)
        {
            if (string.IsNullOrWhiteSpace(device_id))
            {
                return BadRequest(new { message = "device_id query parameter is required" });
            }

            if (!IsDeviceAuthorized(device_id)) return Unauthorized();

            var commands = await _deviceService.GetPendingCommandsAsync(device_id, ct);
            if (commands.Count == 0) return NoContent();
            return Ok(commands);
        }

        [HttpPost("command-confirmation")]
        public async Task<IActionResult> ConfirmCommand(CancellationToken ct)
        {
            CommandConfirmationDto? dto;
            try
            {
                dto = await BindCommandConfirmationAsync(ct);
            }
            catch (JsonException ex)
            {
                return BadRequest(new { message = $"Invalid JSON payload: {ex.Message}" });
            }

            if (dto == null || string.IsNullOrWhiteSpace(dto.DeviceId) || dto.CommandId <= 0)
            {
                return BadRequest(new { message = "Invalid confirmation payload" });
            }

            if (!IsDeviceAuthorized(dto.DeviceId)) return Unauthorized();

            bool updated = await _deviceService.ConfirmCommandAsync(dto, ct);
            if (!updated)
            {
                return NotFound(new { message = $"Command {dto.CommandId} for device '{dto.DeviceId}' not found." });
            }

            return Ok();
        }

        [HttpGet("commands/queue")]
        public async Task<IActionResult> GetCommandQueue(CancellationToken ct)
        {
            var queued = await _context.DeviceCommands
                .AsNoTracking()
                .OrderByDescending(c => c.CreatedAt)
                .Take(50)
                .ToListAsync(ct);

            return Ok(queued);
        }

        [HttpDelete("commands/queue")]
        public async Task<IActionResult> ClearCommandQueue(CancellationToken ct)
        {
            var active = await _context.DeviceCommands
                .Where(c => c.Status == "Pending" || c.Status == "Sent")
                .ToListAsync(ct);

            int removedHistory = await _context.DeviceCommands
                .Where(c => c.Status == "Executed" || c.Status == "Failed")
                .ExecuteDeleteAsync(ct);

            if (active.Count > 0)
            {
                var now = DateTime.UtcNow;
                foreach (var cmd in active)
                {
                    cmd.Status = "Failed";
                    cmd.ExecutedAt = now;
                    cmd.Response = "Cleared from queue by operator";
                }
                await _context.SaveChangesAsync(ct);
            }

            _stateStore.ClearAllActiveCommands();

            if (active.Count > 0)
            {
                foreach (var cmd in active)
                {
                    await _broadcaster.BroadcastCommandUpdatedAsync(cmd, ct);
                }
            }

            return Ok(new { cleared = active.Count, removedHistory });
        }

        private bool IsDeviceAuthorized(string deviceId)
            => _auth.IsAuthorized(deviceId.Trim(), Request.Headers[DeviceAuthenticator.HeaderName].ToString());

        private async Task<SensorDataDto?> BindSensorDataAsync(CancellationToken ct)
        {
            if (Request.HasFormContentType)
            {
                var form = await Request.ReadFormAsync(ct);
                return new SensorDataDto
                {
                    DeviceId = form["device_id"].ToString(),
                    DeviceName = NullIfEmpty(form["device_name"]),
                    SensorValue = ParseFloat(form["sensor_value"]),
                    Temperature = ParseFloat(form["temperature"]),
                    Ph = ParseFloat(form["ph"]),
                    Tds = ParseFloat(form["tds"]),
                    WaterLevel = ParseFloat(form["water_level"]),
                    DissolvedOxygen = ParseFloat(form["dissolved_oxygen"]),
                    AmbientTemp = ParseFloat(form["ambient_temp"]),
                    Humidity = ParseFloat(form["humidity"]),
                    LedState = form["led_state"].ToString(),
                    PumpState = form["pump_state"].ToString(),
                    ActiveSensors = NullIfEmpty(form["active_sensors"]),
                    System = NullIfEmpty(form["system"]),
                    FirmwareVersion = NullIfEmpty(form["firmware_version"]),
                    MacAddress = NullIfEmpty(form["mac_address"]),
                    IpAddress = NullIfEmpty(form["ip_address"])
                };
            }

            return await Request.ReadFromJsonAsync<SensorDataDto>(cancellationToken: ct);
        }

        private async Task<CommandConfirmationDto?> BindCommandConfirmationAsync(CancellationToken ct)
        {
            if (Request.HasFormContentType)
            {
                var form = await Request.ReadFormAsync(ct);
                int.TryParse(form["command_id"].ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out int cmdId);
                return new CommandConfirmationDto
                {
                    DeviceId = form["device_id"].ToString(),
                    CommandId = cmdId,
                    Status = form["status"].ToString(),
                    Response = form["response"].ToString()
                };
            }

            return await Request.ReadFromJsonAsync<CommandConfirmationDto>(cancellationToken: ct);
        }

        private static float ParseFloat(string? raw)
            => float.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out float v) ? v : 0f;

        private static string? NullIfEmpty(string? raw)
            => string.IsNullOrWhiteSpace(raw) ? null : raw.Trim();
    }
}
