using System;
using System.ComponentModel.DataAnnotations;

namespace IoTBackend.Models
{
    /// <summary>
    /// Persisted interactive circuit wiring layout for a specific device node.
    /// </summary>
    public class CircuitLayout
    {
        public int Id { get; set; }

        [MaxLength(128)]
        public string DeviceId { get; set; } = string.Empty;

        public string ComponentsJson { get; set; } = "[]";
        public string WiresJson { get; set; } = "[]";
        public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    }
}
