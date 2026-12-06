using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using IoTBackend.Models;

namespace IoTBackend.Data
{
    /// <summary>
    /// Seeds initial configuration and default automation schedules on first boot.
    /// Never seeds fake alerts or mock devices.
    /// </summary>
    public static class DbSeeder
    {
        public static async Task SeedAsync(IoTDbContext db, CancellationToken ct = default)
        {
            if (!await db.SystemSettings.AnyAsync(ct))
            {
                db.SystemSettings.Add(new SystemSettings
                {
                    BackendUrl = "http://localhost:5119",
                    UseMock = false,
                    CalibrationPhOffset = 0.0f,
                    CalibrationTdsFactor = 1.0f,
                    PhMin = 5.5f,
                    PhMax = 6.5f,
                    TdsMin = 800f,
                    TdsMax = 1200f,
                    TempMin = 18.0f,
                    TempMax = 23.0f,
                    WaterLevelMin = 70f,
                    HumidityMin = 50f,
                    HumidityMax = 70f
                });
                await db.SaveChangesAsync(ct);
            }

            if (!await db.AutomationSchedules.AnyAsync(ct) && !await db.Devices.AnyAsync(ct))
            {
                var defaults = new List<AutomationSchedule>
                {
                    new AutomationSchedule
                    {
                        Id = "sch-1",
                        Name = "NFT Water Pump Cycle",
                        Description = "Runs peristaltic pump for nutrient recirculation",
                        Type = "watering",
                        TimeStart = "08:00",
                        Duration = 15,
                        Active = true,
                        TargetDevice = "ESP32_001"
                    },
                    new AutomationSchedule
                    {
                        Id = "sch-2",
                        Name = "Daylight LED Cycle",
                        Description = "Maintains 16-hour lighting cycle for photosynthesis",
                        Type = "lighting",
                        TimeStart = "06:00",
                        TimeEnd = "22:00",
                        Active = true,
                        TargetDevice = "ESP32_001"
                    },
                    new AutomationSchedule
                    {
                        Id = "sch-3",
                        Name = "DWC Aeration Timer",
                        Description = "Keeps oxygen levels optimized in reservoir",
                        Type = "watering",
                        TimeStart = "00:00",
                        Duration = 60,
                        Active = true,
                        TargetDevice = "ESP32_002"
                    },
                    new AutomationSchedule
                    {
                        Id = "sch-4",
                        Name = "Nutrient Dosing Program",
                        Description = "Calibrates pH down dosing pumps",
                        Type = "nutrient",
                        TimeStart = "07:00",
                        Duration = 2,
                        Active = false,
                        TargetDevice = "ESP32_003"
                    }
                };

                db.AutomationSchedules.AddRange(defaults);
                await db.SaveChangesAsync(ct);
            }
        }
    }
}
