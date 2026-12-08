#!/usr/bin/env python3
"""Compare illustrative JSON and MessagePack SignalR telemetry envelopes."""

import json
import statistics
import timeit

try:
    import msgpack
except ImportError as exc:
    raise SystemExit("Install the optional 'msgpack' Python package to run this comparison.") from exc


reading = {
    "id": 12345,
    "deviceId": "ESP32_001",
    "sensorValue": 0.0,
    "temperature": 20.2,
    "ph": 6.2,
    "tds": 1014.3,
    "waterLevel": 90.5,
    "dissolvedOxygen": 7.2,
    "ambientTemp": 22.5,
    "humidity": 60.0,
    "ledState": "on",
    "pumpState": "off",
    "activeSensors": "ph,tds,temperature,waterLevel,dissolvedOxygen,ambientTemp,humidity",
    "timestamp": "2026-12-08T09:00:00.0000000Z",
    "receivedAt": "2026-12-08T09:00:00.0000000Z",
    "moisture": 0.0,
}
json_message = {"type": 1, "target": "TelemetryReceived", "arguments": [reading]}
binary_message = [1, {}, None, "TelemetryReceived", [reading]]


def json_bytes():
    return json.dumps(json_message, separators=(",", ":"), ensure_ascii=False).encode() + b"\x1e"


def binary_bytes():
    return msgpack.packb(binary_message, use_bin_type=True)


print(f"JSON bytes including record separator: {len(json_bytes())}")
print(f"MessagePack bytes excluding length prefix: {len(binary_bytes())}")
for name, encode in (("JSON", json_bytes), ("MessagePack", binary_bytes)):
    samples = timeit.repeat(encode, number=10_000, repeat=5)
    print(f"{name} median encode time: {statistics.median(samples) * 100:.2f} us/message")
