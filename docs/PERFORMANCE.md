# Performance measurement

Telemetry is posted every two seconds by default. Each successful post currently
persists the reading and computes full system statistics before responding.
Command delivery uses the telemetry response and an additional periodic GET;
this is not a push transport.

## Payload comparison

`python scripts/measure-telemetry-payload.py` requires the optional Python
`msgpack` package. On a local run on 2026-12-08, the representative telemetry
envelope was 445 bytes as JSON (including the record separator) and 407 bytes
as MessagePack (excluding its length prefix). Median Python encoding time over
five runs of 10,000 messages was 5.90 and 1.28 microseconds respectively.

This is an illustrative serialization comparison, **not** a measurement of
the .NET/SignalR implementations or real network latency. Actual bytes depend
on the SignalR serializer, framing, transport, data and compression. Do not
enable MessagePack solely on this result; compare real traffic and client
compatibility first.

## Production measurements

The backend exposes the `IoTBackend.Performance` .NET meter. Its histograms
are in milliseconds and include successful operations only:

| Instrument | Measures |
| --- | --- |
| `hydroflow.telemetry.duration` | Full successful telemetry service processing |
| `hydroflow.telemetry.save.duration` | Telemetry and command database save |
| `hydroflow.telemetry.stats.duration` | Statistics calculation and broadcast after a reading |
| `hydroflow.command.delivery.delay` | Queueing to first claim by telemetry or command GET |
| `hydroflow.command.confirmation.delay` | Queueing to a persisted device confirmation |

Use an OpenTelemetry metrics collector or a compatible .NET metrics tool to
record histograms and compare distributions under representative device counts,
with and without connected dashboards. Delivery delay is time until server-side
claim, not physical receipt; confirmation delay includes execution and the
confirmation POST. Repeated confirmations produce repeated samples. Client-side
timing and hardware logs are also needed.

No SQL-backed load measurement was available for this evaluation. The existing
per-reading statistics computation executes database queries for devices,
latest readings, settings and alerts; measure its duration and database load
before adding a cache, whose invalidation must cover settings, alerts, device
changes and concurrent app instances. Batching history writes could reduce
database round trips, but must preserve immediate threshold evaluation, command
delivery, ordering and crash durability. Measure save latency and write load
first; no batching or cache has been enabled.

## Device WebSocket channel

`/ws/device?device_id=<id>` (same App Service, WebSockets already enabled)
keeps one persistent socket per device. Messages are JSON text:

- device to server: `{"type":"telemetry", ...same fields as /api/sensor-data}`,
  `{"type":"ack","command_id":1,"status":"Executed","response":"OK"}`, `{"type":"ping"}`
- server to device: `{"type":"commands","commands":[...]}`, `ack_received`, `pong`

Queueing a command pushes it immediately (`DeviceChannel.NotifyCommandQueuedAsync`);
on connect, pending commands are delivered at once. The socket identity overrides
any `device_id` in the payload. A reconnect replaces the previous session.

Measured locally against SQL Server 2022 (Docker) with an authenticated
socket: a queued command reached the device 70 ms after the queue request
returned, versus up to about 1 s (inline telemetry response/GET stagger) or 5 s
(long sensor intervals) when polling. This is one local run, not hardware or
WAN latency.

Safety: `DeviceAuth:Required=true` makes the socket and the HTTP device
endpoints (`sensor-data`, `commands` GET, `command-confirmation`) require an
`X-Device-Key` header matching `DeviceAuth:Keys:<deviceId>` or
`DeviceAuth:SharedKey` (constant-time comparison). It defaults to `false` so
existing firmware keeps working; enable it once all devices carry a key.
Delivery is at-least-once: un-acked `Sent` commands are re-sent after 20 s, so
the firmware remembers recent command ids and only re-acks duplicates. HTTP
polling remains the fallback while the socket is down.

Firmware (`USE_WEBSOCKET`) needs the `WebSockets` Arduino library and was **not
compiled or run on hardware** here. TLS is verified only if `wsRootCA` is set;
otherwise the peer is not verified, as before. Hardware tests for reconnects,
pump safety, duplicate delivery and key rotation are still required.

MQTT was not chosen: it needs a separate broker/TCP listener that App Service
cannot host, whereas WebSocket reuses the existing deployment.

## Caching, batching, MessagePack

- Stats: telemetry now reuses one stats computation per 750 ms window across
  devices (`hydroflow.telemetry.stats.coalesced` counts reuses). Other stats
  callers are uncached. Bounded staleness is under 750 ms and per-instance.
  Not benchmarked under load.
- Database write batching: not implemented; it risks durability and ordering
  and needs measured save latency first.
- MessagePack: not enabled. `Microsoft.AspNetCore.SignalR.Protocols.MessagePack`
  10.0.9 pulls `MessagePack` 2.5.301, which carries a moderate-severity
  advisory (NU1902), and the payload gain is about 9%. Revisit when a fixed
  version exists and the web and Flutter clients are migrated.
