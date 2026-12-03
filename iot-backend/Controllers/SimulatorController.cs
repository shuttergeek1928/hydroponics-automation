using System;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc;
using IoTBackend.DTOs;
using IoTBackend.Services;

namespace IoTBackend.Controllers
{
    [ApiController]
    [Route("api/simulator")]
    public class SimulatorController : ControllerBase
    {
        private readonly IHardwareSimulatorService _simulator;

        public SimulatorController(IHardwareSimulatorService simulator)
        {
            _simulator = simulator;
        }

        [HttpGet("nodes")]
        public IActionResult GetNodes()
            => Ok(_simulator.GetNodes());

        [HttpPost("nodes")]
        public async Task<IActionResult> CreateNode([FromBody] CreateSimulatedNodeDto dto, CancellationToken ct)
        {
            try
            {
                var created = await _simulator.CreateNodeAsync(dto, ct);
                return Ok(created);
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                return Conflict(new { message = ex.Message });
            }
        }

        [HttpPost("nodes/{deviceId}/start")]
        public async Task<IActionResult> StartNode(string deviceId, CancellationToken ct)
        {
            var node = await _simulator.StartAsync(deviceId, ct);
            if (node == null) return NotFound();
            return Ok(node);
        }

        [HttpPost("nodes/{deviceId}/stop")]
        public async Task<IActionResult> StopNode(string deviceId, CancellationToken ct)
        {
            var node = await _simulator.StopAsync(deviceId, ct);
            if (node == null) return NotFound();
            return Ok(node);
        }

        [HttpPost("nodes/{deviceId}/sample")]
        public async Task<IActionResult> TriggerSample(string deviceId, CancellationToken ct)
        {
            var node = await _simulator.TriggerSampleAsync(deviceId, ct);
            if (node == null) return NotFound();
            return Ok(node);
        }

        [HttpPut("nodes/{deviceId}/pins")]
        [HttpPatch("nodes/{deviceId}/pins")]
        public async Task<IActionResult> UpdatePins(string deviceId, [FromBody] SimulatorPinPatchDto patch, CancellationToken ct)
        {
            var node = await _simulator.UpdateNodePinsAsync(deviceId, patch, ct);
            if (node == null) return NotFound();
            return Ok(node);
        }

        [HttpDelete("nodes/{deviceId}")]
        public async Task<IActionResult> DeleteNode(string deviceId, CancellationToken ct)
        {
            bool removed = await _simulator.RemoveNodeAsync(deviceId, ct);
            if (!removed) return NotFound();
            return NoContent();
        }

        [HttpPost("nodes/{deviceId}/preset")]
        public async Task<IActionResult> ApplyPreset(string deviceId, [FromBody] SimulatorPresetDto dto, CancellationToken ct)
        {
            try
            {
                var node = await _simulator.ApplyPresetAsync(deviceId, dto.Preset, ct);
                if (node == null) return NotFound();
                return Ok(node);
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
        }

        [HttpGet("logs")]
        public IActionResult GetLogs([FromQuery] string? deviceId = null, [FromQuery] int limit = 200)
            => Ok(_simulator.GetLogs(deviceId, limit));

        [HttpDelete("logs")]
        public IActionResult ClearLogs([FromQuery] string? deviceId = null)
        {
            _simulator.ClearLogs(deviceId);
            return NoContent();
        }
    }
}
