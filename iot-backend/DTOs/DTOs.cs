using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Mvc;

namespace IoTBackend.DTOs
{
    public class SensorDataDto
    {
        [FromForm(Name = "device_id")]
        [JsonPropertyName("device_id")]
        public string DeviceId { get; set; } = string.Empty;
        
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
}
