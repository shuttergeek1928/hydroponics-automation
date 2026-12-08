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

## Device transport safety

The current ESP32 firmware uses HTTP polling and disables TLS certificate
verification. Legacy telemetry, command GET and confirmation endpoints are
not authenticated. A WebSocket or MQTT connection alone would not protect
commands while those endpoints remain available. A production migration needs
per-device credentials across all device endpoints, verified TLS, a rollout
and legacy-device policy, durable acknowledgement and duplicate-execution
handling, plus hardware tests for reconnects and pump safety. No transport
change has been enabled without that validation.
