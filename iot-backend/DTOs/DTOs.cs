using System;
using System.Collections.Generic;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Mvc;

namespace IoTBackend.DTOs
{
    public class SensorDataDto
    {
        [FromForm(Name = "device_id")]
        [JsonPropertyName("device_id")]
        public string DeviceId { get; set; } = string.Empty;

        [FromForm(Name = "device_name")]
        [JsonPropertyName("device_name")]
        public string? DeviceName { get; set; }

        [FromForm(Name = "sensor_value")]
        [JsonPropertyName("sensor_value")]
        public float SensorValue { get; set; }

        [FromForm(Name = "temperature")]
        [JsonPropertyName("temperature")]
        public float Temperature { get; set; }

        [FromForm(Name = "ph")]
        [JsonPropertyName("ph")]
        public float Ph { get; set; }

        [FromForm(Name = "tds")]
        [JsonPropertyName("tds")]
        public float Tds { get; set; }

        [FromForm(Name = "water_level")]
        [JsonPropertyName("water_level")]
        public float WaterLevel { get; set; }

        [FromForm(Name = "dissolved_oxygen")]
        [JsonPropertyName("dissolved_oxygen")]
        public float DissolvedOxygen { get; set; }

        [FromForm(Name = "ambient_temp")]
        [JsonPropertyName("ambient_temp")]
        public float AmbientTemp { get; set; }

        [FromForm(Name = "humidity")]
        [JsonPropertyName("humidity")]
        public float Humidity { get; set; }

        [FromForm(Name = "led_state")]
        [JsonPropertyName("led_state")]
        public string LedState { get; set; } = string.Empty;

        [FromForm(Name = "pump_state")]
        [JsonPropertyName("pump_state")]
        public string PumpState { get; set; } = string.Empty;

        [FromForm(Name = "active_sensors")]
        [JsonPropertyName("active_sensors")]
        public string? ActiveSensors { get; set; }

        [FromForm(Name = "system")]
        [JsonPropertyName("system")]
        public string? System { get; set; }

        [FromForm(Name = "firmware_version")]
        [JsonPropertyName("firmware_version")]
        public string? FirmwareVersion { get; set; }

        [FromForm(Name = "mac_address")]
        [JsonPropertyName("mac_address")]
        public string? MacAddress { get; set; }

        [FromForm(Name = "ip_address")]
        [JsonPropertyName("ip_address")]
        public string? IpAddress { get; set; }
    }

    public class CommandConfirmationDto
    {
        [FromForm(Name = "device_id")]
        [JsonPropertyName("device_id")]
        public string DeviceId { get; set; } = string.Empty;

        [FromForm(Name = "command_id")]
        [JsonPropertyName("command_id")]
        public int CommandId { get; set; }

        [FromForm(Name = "status")]
        [JsonPropertyName("status")]
        public string Status { get; set; } = string.Empty;

        [FromForm(Name = "response")]
        [JsonPropertyName("response")]
        public string Response { get; set; } = string.Empty;
    }

    public class CreateCommandDto
    {
        public string CommandType { get; set; } = string.Empty;
        public string CommandValue { get; set; } = string.Empty;
    }

    /// <summary>
    /// DTO for updating a registered device's display name and hydroponic system type.
    /// </summary>
    public class UpdateDeviceDto
    {
        public string Name { get; set; } = string.Empty;
        public string System { get; set; } = "NFT";
    }

    /// <summary>
    /// Aggregated dashboard KPI metrics computed from persisted devices, telemetry, and alerts.
    /// </summary>
    public class SystemStatsDto
    {
        public int TotalSystems { get; set; }
        public int ActiveSystems { get; set; }
        public int AlertSystems { get; set; }
        public int OnlineDevices { get; set; }
        public int OfflineDevices { get; set; }
        public float AveragePh { get; set; }
        public float AverageTds { get; set; }
        public float AverageWaterTemp { get; set; }
        public float AverageDissolvedOxygen { get; set; }
    }

    /// <summary>
    /// Persisted circuit wiring layout payload for a device node.
    /// </summary>
    public class CircuitLayoutDto
    {
        public string DeviceId { get; set; } = string.Empty;
        public string ComponentsJson { get; set; } = "[]";
        public string WiresJson { get; set; } = "[]";
        public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    }

    /// <summary>
    /// Real-time pin electrical and engineering state for a simulated ESP32 GPIO channel.
    /// </summary>
    public class SimulatedPinStateDto
    {
        public int Gpio { get; set; }
        public string Label { get; set; } = string.Empty;
        public string Role { get; set; } = string.Empty;
        public string Mode { get; set; } = "ADC_INPUT";
        public string? SensorKey { get; set; }
        public bool Enabled { get; set; }
        public float Voltage { get; set; }
        public int AdcRaw { get; set; }
        public bool DigitalHigh { get; set; }
        public float EngineeringValue { get; set; }
        public string Unit { get; set; } = string.Empty;
    }

    /// <summary>
    /// Full state snapshot for a virtual ESP32 simulator node.
    /// </summary>
    public class SimulatedNodeStateDto
    {
        public string DeviceId { get; set; } = string.Empty;
        public string Name { get; set; } = string.Empty;
        public string System { get; set; } = "NFT";
        public bool IsRunning { get; set; }
        public bool ClosedLoopPhysics { get; set; }
        public int SensorIntervalMs { get; set; }
        public float Ph { get; set; }
        public float Tds { get; set; }
        public float Temperature { get; set; }
        public float WaterLevel { get; set; }
        public float DissolvedOxygen { get; set; }
        public float AmbientTemp { get; set; }
        public float Humidity { get; set; }
        public float Moisture { get; set; }
        public bool EnablePh { get; set; }
        public bool EnableTds { get; set; }
        public bool EnableWaterTemp { get; set; }
        public bool EnableWaterLevel { get; set; }
        public bool EnableDo { get; set; }
        public bool EnableAmbientTemp { get; set; }
        public bool EnableHumidity { get; set; }
        public bool EnableMoisture { get; set; }
        public string LedState { get; set; } = "off";
        public string PumpState { get; set; } = "off";
        public int PumpRemainingSeconds { get; set; }
        public long UptimeSeconds { get; set; }
        public long TxCount { get; set; }
        public long RxCommandCount { get; set; }
        public DateTime? LastTelemetryAt { get; set; }
        public List<SimulatedPinStateDto> Pins { get; set; } = new();
    }

    /// <summary>
    /// Partial update payload for modifying simulated sensor values, enable flags, or relays.
    /// </summary>
    public class SimulatorPinPatchDto
    {
        public float? Ph { get; set; }
        public float? Tds { get; set; }
        public float? Temperature { get; set; }
        public float? WaterLevel { get; set; }
        public float? DissolvedOxygen { get; set; }
        public float? AmbientTemp { get; set; }
        public float? Humidity { get; set; }
        public float? Moisture { get; set; }
        public bool? EnablePh { get; set; }
        public bool? EnableTds { get; set; }
        public bool? EnableWaterTemp { get; set; }
        public bool? EnableWaterLevel { get; set; }
        public bool? EnableDo { get; set; }
        public bool? EnableAmbientTemp { get; set; }
        public bool? EnableHumidity { get; set; }
        public bool? EnableMoisture { get; set; }
        public string? LedState { get; set; }
        public string? PumpState { get; set; }
        public int? SensorIntervalMs { get; set; }
        public bool? ClosedLoopPhysics { get; set; }
        public bool PushImmediately { get; set; }
    }

    /// <summary>
    /// Ring-buffered serial monitor output line emitted by a virtual ESP32 node.
    /// </summary>
    public class SimulatorSerialLogDto
    {
        public long Id { get; set; }
        public string DeviceId { get; set; } = string.Empty;
        public DateTime Timestamp { get; set; }
        public string Level { get; set; } = "INFO";
        public string Line { get; set; } = string.Empty;
    }

    /// <summary>
    /// Request payload for spawning a new virtual ESP32 simulator node.
    /// </summary>
    public class CreateSimulatedNodeDto
    {
        public string DeviceId { get; set; } = string.Empty;
        public string Name { get; set; } = string.Empty;
        public string System { get; set; } = "NFT";
        public bool TdsOnlyMode { get; set; }
    }

    /// <summary>
    /// Request payload for applying a named calibration/fault preset to a simulated node.
    /// </summary>
    public class SimulatorPresetDto
    {
        public string Preset { get; set; } = "optimal";
    }
}
