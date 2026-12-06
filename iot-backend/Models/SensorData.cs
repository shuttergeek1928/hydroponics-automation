using System;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;
using System.Text.Json.Serialization;

namespace IoTBackend.Models
{
    public class SensorData
    {
        public int Id { get; set; }

        [MaxLength(128)]
        public string DeviceId { get; set; } = string.Empty;

        public float SensorValue { get; set; } // Moisture (drip zone)
        public float Temperature { get; set; } // Water Temp
        public float Ph { get; set; }
        public float Tds { get; set; }
        public float WaterLevel { get; set; }
        public float DissolvedOxygen { get; set; }
        public float AmbientTemp { get; set; }
        public float Humidity { get; set; }

        [MaxLength(16)]
        public string LedState { get; set; } = string.Empty;

        [MaxLength(16)]
        public string PumpState { get; set; } = string.Empty;

        [MaxLength(256)]
        public string ActiveSensors { get; set; } = string.Empty;

        public DateTime Timestamp { get; set; }
        public DateTime ReceivedAt { get; set; }

        [NotMapped]
        [JsonPropertyName("moisture")]
        public float Moisture => SensorValue;

        [JsonIgnore]
        public Device? Device { get; set; }
    }
}
