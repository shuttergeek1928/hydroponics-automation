using System.ComponentModel.DataAnnotations;

namespace IoTBackend.Models
{
    public class AutomationSchedule
    {
        [MaxLength(128)]
        public string Id { get; set; } = string.Empty;

        [MaxLength(200)]
        public string Name { get; set; } = string.Empty;

        [MaxLength(512)]
        public string Description { get; set; } = string.Empty;

        [MaxLength(32)]
        public string Type { get; set; } = string.Empty; // watering, lighting, nutrient

        [MaxLength(32)]
        public string TimeStart { get; set; } = string.Empty;

        [MaxLength(32)]
        public string? TimeEnd { get; set; }

        public int? Duration { get; set; } // minutes
        public bool Active { get; set; }

        [MaxLength(128)]
        public string TargetDevice { get; set; } = string.Empty;
    }
}
