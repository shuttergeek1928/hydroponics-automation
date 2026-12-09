using System;
using System.Collections.Concurrent;
using System.Threading.Tasks;
using Microsoft.AspNetCore.SignalR;
using IoTBackend.DTOs;
using IoTBackend.Services;

namespace IoTBackend.Hubs
{
    /// <summary>
    /// SignalR hub streaming real-time hydroponics telemetry, device status, alerts, commands,
    /// and interactive ESP32 hardware simulator controls.
    /// </summary>
    public class HydroponicsHub : Hub
    {
        private static readonly ConcurrentDictionary<string, byte> ActiveConnections = new();
        private readonly IHardwareSimulatorService _simulator;

        public static bool HasConnectedClients => !ActiveConnections.IsEmpty;

        public HydroponicsHub(IHardwareSimulatorService simulator)
        {
            _simulator = simulator;
        }

        public override Task OnConnectedAsync()
        {
            ActiveConnections.TryAdd(Context.ConnectionId, 0);
            return base.OnConnectedAsync();
        }

        public override Task OnDisconnectedAsync(Exception? exception)
        {
            ActiveConnections.TryRemove(Context.ConnectionId, out _);
            return base.OnDisconnectedAsync(exception);
        }

        public async Task JoinDeviceGroup(string deviceId)
        {
            if (!string.IsNullOrWhiteSpace(deviceId))
            {
                await Groups.AddToGroupAsync(Context.ConnectionId, $"device:{deviceId.Trim()}");
            }
        }

        public async Task LeaveDeviceGroup(string deviceId)
        {
            if (!string.IsNullOrWhiteSpace(deviceId))
            {
                await Groups.RemoveFromGroupAsync(Context.ConnectionId, $"device:{deviceId.Trim()}");
            }
        }

        public Task<SimulatedNodeStateDto?> UpdateSimulatorPins(string deviceId, SimulatorPinPatchDto patch)
            => _simulator.UpdateNodePinsAsync(deviceId, patch, Context.ConnectionAborted);

        public Task<SimulatedNodeStateDto?> TriggerSimulatorSample(string deviceId)
            => _simulator.TriggerSampleAsync(deviceId, Context.ConnectionAborted);
    }
}
