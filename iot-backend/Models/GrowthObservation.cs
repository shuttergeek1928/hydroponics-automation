using System;
using System.ComponentModel.DataAnnotations;

namespace IoTBackend.Models
{
    public class GrowthObservation
    {
        [MaxLength(128)]
        public string Id { get; set; } = string.Empty;

        [MaxLength(32)]
        public string Date { get; set; } = string.Empty; // YYYY-MM-DD

        [MaxLength(200)]
        public string PlantName { get; set; } = string.Empty;

        [MaxLength(64)]
        public string Stage { get; set; } = string.Empty; // Seedling, Vegetative, Flowering, Fruiting, Harvest

        public double? HeightCm { get; set; }

        [MaxLength(64)]
        public string Health { get; set; } = string.Empty; // Excellent, Good, Fair, Poor

        [MaxLength(2000)]
        public string Notes { get; set; } = string.Empty;

        public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    }
}
