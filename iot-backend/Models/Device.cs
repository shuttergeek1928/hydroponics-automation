using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;

namespace IoTBackend.Models
{
    public class Device
    {
        public int Id { get; set; }

        [MaxLength(128)]
        public string DeviceId { get; set; } = string.Empty;

        [MaxLength(200)]
        public string Name { get; set; } = string.Empty;

        [MaxLength(64)]
        public string System { get; set; } = "NFT";

        public bool IsOnline { get; set; }
        public bool IsSimulated { get; set; }

        [MaxLength(64)]
        public string IpAddress { get; set; } = string.Empty;

        [MaxLength(64)]
        public string MacAddress { get; set; } = string.Empty;

        [MaxLength(64)]
        public string FirmwareVersion { get; set; } = "1.0.0";

        [MaxLength(256)]
        public string ActiveSensors { get; set; } = string.Empty;

        public DateTime LastSeen { get; set; }
        public DateTime CreatedAt { get; set; }

        public ICollection<SensorData> SensorReadings { get; set; } = new List<SensorData>();
        public ICollection<DeviceCommand> Commands { get; set; } = new List<DeviceCommand>();
    }
}
