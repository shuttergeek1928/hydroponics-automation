using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using IoTBackend.DTOs;
using IoTBackend.Models;

namespace IoTBackend.Services
{
    public interface IDeviceChannel
    {
        Task NotifyCommandQueuedAsync(string deviceId);
        Task HandleAsync(HttpContext context, string deviceId);
    }

    // Persistent device WebSocket: commands are pushed the moment they are queued, and telemetry/acks flow back
    // on the same socket. The HTTP endpoints remain as a fallback; Sent commands are re-delivered by the
    // existing retry logic until acked, so devices must treat repeated command ids idempotently.
    public class DeviceChannel : IDeviceChannel
    {
        private const int MaxMessageBytes = 16 * 1024;
        private static readonly JsonSerializerOptions WireOptions = new(JsonSerializerDefaults.Web)
        {
            ReferenceHandler = ReferenceHandler.IgnoreCycles
        };

        private sealed class Session
        {
            public required WebSocket Socket { get; init; }
            public SemaphoreSlim SendLock { get; } = new(1, 1);
        }

        private readonly ConcurrentDictionary<string, Session> _sessions = new(StringComparer.OrdinalIgnoreCase);
        private readonly IServiceScopeFactory _scopes;
        private readonly ILogger<DeviceChannel> _logger;

        public DeviceChannel(IServiceScopeFactory scopes, ILogger<DeviceChannel> logger)
        {
            _scopes = scopes;
            _logger = logger;
        }

        public async Task NotifyCommandQueuedAsync(string deviceId)
        {
            if (!_sessions.TryGetValue(deviceId, out var session)) return;
            try
            {
                using var scope = _scopes.CreateScope();
                var service = scope.ServiceProvider.GetRequiredService<IDeviceService>();
                var commands = await service.GetPendingCommandsAsync(deviceId);
                await SendCommandsAsync(session, commands, CancellationToken.None);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Failed to push commands to {DeviceId}; HTTP/poll fallback will deliver them.", deviceId);
            }
        }

        public async Task HandleAsync(HttpContext context, string deviceId)
        {
            using var socket = await context.WebSockets.AcceptWebSocketAsync();
            var session = new Session { Socket = socket };
            _sessions.AddOrUpdate(deviceId, session, (key, old) =>
            {
                _ = CloseQuietlyAsync(old.Socket);
                return session;
            });
            PerformanceMetrics.DeviceSockets.Add(1);

            var ct = context.RequestAborted;
            var callerIp = context.Connection.RemoteIpAddress?.ToString();
            try
            {
                using (var scope = _scopes.CreateScope())
                {
                    var service = scope.ServiceProvider.GetRequiredService<IDeviceService>();
                    await SendCommandsAsync(session, await service.GetPendingCommandsAsync(deviceId, ct), ct);
                }

                while (socket.State == WebSocketState.Open && !ct.IsCancellationRequested)
                {
                    var text = await ReceiveTextAsync(socket, ct);
                    if (text == null) break;
                    await ProcessMessageAsync(session, deviceId, callerIp, text, ct);
                }
            }
            catch (Exception ex) when (ex is OperationCanceledException or WebSocketException)
            {
            }
            finally
            {
                // Only remove our own session; a reconnect may already have replaced it.
                _sessions.TryRemove(new KeyValuePair<string, Session>(deviceId, session));
                PerformanceMetrics.DeviceSockets.Add(-1);
                await CloseQuietlyAsync(socket);
            }
        }

        private async Task ProcessMessageAsync(Session session, string deviceId, string? callerIp, string text, CancellationToken ct)
        {
            string? type;
            try
            {
                using var doc = JsonDocument.Parse(text);
                type = doc.RootElement.TryGetProperty("type", out var t) ? t.GetString() : null;
            }
            catch (JsonException)
            {
                await SendAsync(session, new { type = "error", message = "invalid json" }, ct);
                return;
            }

            using var scope = _scopes.CreateScope();
            var service = scope.ServiceProvider.GetRequiredService<IDeviceService>();

            switch (type)
            {
                case "telemetry":
                    var dto = JsonSerializer.Deserialize<SensorDataDto>(text);
                    if (dto == null) return;
                    dto.DeviceId = deviceId; // the authenticated socket identity wins over the payload
                    var commands = await service.RecordSensorDataAsync(dto, callerIp, isSimulated: false, ct);
                    await SendCommandsAsync(session, commands, ct);
                    break;
                case "ack":
                    var ack = JsonSerializer.Deserialize<CommandConfirmationDto>(text);
                    if (ack == null || ack.CommandId <= 0) return;
                    ack.DeviceId = deviceId;
                    var ok = await service.ConfirmCommandAsync(ack, ct);
                    await SendAsync(session, new { type = "ack_received", command_id = ack.CommandId, found = ok }, ct);
                    break;
                case "ping":
                    await service.RecordHeartbeatAsync(deviceId, callerIp, ct);
                    await SendAsync(session, new { type = "pong" }, ct);
                    break;
            }
        }

        private Task SendCommandsAsync(Session session, List<DeviceCommand> commands, CancellationToken ct)
            => commands.Count == 0 ? Task.CompletedTask : SendAsync(session, new { type = "commands", commands }, ct);

        private static async Task SendAsync(Session session, object payload, CancellationToken ct)
        {
            var bytes = JsonSerializer.SerializeToUtf8Bytes(payload, WireOptions);
            await session.SendLock.WaitAsync(ct);
            try
            {
                if (session.Socket.State == WebSocketState.Open)
                {
                    await session.Socket.SendAsync(bytes, WebSocketMessageType.Text, true, ct);
                }
            }
            finally
            {
                session.SendLock.Release();
            }
        }

        private static async Task<string?> ReceiveTextAsync(WebSocket socket, CancellationToken ct)
        {
            var buffer = new byte[4096];
            using var ms = new MemoryStream();
            while (true)
            {
                var result = await socket.ReceiveAsync(buffer, ct);
                if (result.MessageType == WebSocketMessageType.Close) return null;
                ms.Write(buffer, 0, result.Count);
                if (ms.Length > MaxMessageBytes)
                {
                    await socket.CloseAsync(WebSocketCloseStatus.MessageTooBig, "too large", CancellationToken.None);
                    return null;
                }
                if (result.EndOfMessage) return Encoding.UTF8.GetString(ms.GetBuffer(), 0, (int)ms.Length);
            }
        }

        private static async Task CloseQuietlyAsync(WebSocket socket)
        {
            try
            {
                if (socket.State is WebSocketState.Open or WebSocketState.CloseReceived)
                {
                    await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "closing", CancellationToken.None);
                }
            }
            catch
            {
            }
        }
    }
}
