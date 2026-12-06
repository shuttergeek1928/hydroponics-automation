using System;
using System.ComponentModel.DataAnnotations;

namespace IoTBackend.Models
{
    public class AlertLog
    {
        [MaxLength(128)]
        public string Id { get; set; } = string.Empty;

        [MaxLength(128)]
        public string DeviceId { get; set; } = string.Empty;

        [MaxLength(200)]
        public string DeviceName { get; set; } = string.Empty;

        [MaxLength(32)]
        public string Severity { get; set; } = "warning"; // critical, warning, info

        [MaxLength(512)]
        public string Message { get; set; } = string.Empty;

        public DateTime Timestamp { get; set; }
        public bool Resolved { get; set; }
        public DateTime? ResolvedAt { get; set; }

        [MaxLength(64)]
        public string SensorType { get; set; } = string.Empty;

        public float? Value { get; set; }
    }
}
