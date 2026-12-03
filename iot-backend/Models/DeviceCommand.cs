using System;
using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;

namespace IoTBackend.Models
{
    public class DeviceCommand
    {
        public int Id { get; set; }

        [MaxLength(128)]
        public string DeviceId { get; set; } = string.Empty;

        [MaxLength(64)]
        public string CommandType { get; set; } = string.Empty;

        [MaxLength(256)]
        public string CommandValue { get; set; } = string.Empty;

        [MaxLength(32)]
        public string Status { get; set; } = "Pending"; // Pending, Sent, Executed, Failed

        public DateTime CreatedAt { get; set; }
        public DateTime? ExecutedAt { get; set; }

        [MaxLength(512)]
        public string Response { get; set; } = string.Empty;

        [JsonIgnore]
        public Device? Device { get; set; }
    }
}
