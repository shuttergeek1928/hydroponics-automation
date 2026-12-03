using System;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;
using IoTBackend.Models;

namespace IoTBackend.Data
{
    public class IoTDbContext : DbContext
    {
        public IoTDbContext(DbContextOptions<IoTDbContext> options) : base(options) { }

        public DbSet<Device> Devices { get; set; }
        public DbSet<SensorData> SensorData { get; set; }
        public DbSet<DeviceCommand> DeviceCommands { get; set; }
        public DbSet<SystemSettings> SystemSettings { get; set; }
        public DbSet<AutomationSchedule> AutomationSchedules { get; set; }
        public DbSet<AlertLog> AlertLogs { get; set; }
        public DbSet<GrowthObservation> GrowthObservations { get; set; }
        public DbSet<CircuitLayout> CircuitLayouts { get; set; }

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            modelBuilder.Entity<Device>()
                .HasIndex(d => d.DeviceId)
                .IsUnique();

            modelBuilder.Entity<Device>()
                .HasMany(d => d.SensorReadings)
                .WithOne(s => s.Device)
                .HasPrincipalKey(d => d.DeviceId)
                .HasForeignKey(s => s.DeviceId);

            modelBuilder.Entity<Device>()
                .HasMany(d => d.Commands)
                .WithOne(c => c.Device)
                .HasPrincipalKey(d => d.DeviceId)
                .HasForeignKey(c => c.DeviceId);

            modelBuilder.Entity<SensorData>()
                .HasIndex(s => new { s.DeviceId, s.Timestamp });

            modelBuilder.Entity<DeviceCommand>()
                .HasIndex(c => new { c.DeviceId, c.Status, c.CreatedAt });

            modelBuilder.Entity<AlertLog>()
                .HasIndex(a => new { a.Resolved, a.Timestamp });

            modelBuilder.Entity<CircuitLayout>()
                .HasIndex(c => c.DeviceId)
                .IsUnique();

            // Guarantee DateTimeKind.Utc on all materialized DateTime/DateTime? properties
            // so System.Text.Json always serializes ISO-8601 strings with trailing 'Z'.
            var utcConverter = new ValueConverter<DateTime, DateTime>(
                v => v.Kind == DateTimeKind.Utc ? v : v.ToUniversalTime(),
                v => DateTime.SpecifyKind(v, DateTimeKind.Utc));

            var nullableUtcConverter = new ValueConverter<DateTime?, DateTime?>(
                v => v.HasValue ? (v.Value.Kind == DateTimeKind.Utc ? v.Value : v.Value.ToUniversalTime()) : null,
                v => v.HasValue ? DateTime.SpecifyKind(v.Value, DateTimeKind.Utc) : null);

            foreach (var entityType in modelBuilder.Model.GetEntityTypes())
            {
                foreach (var property in entityType.GetProperties())
                {
                    if (property.ClrType == typeof(DateTime))
                    {
                        property.SetValueConverter(utcConverter);
                    }
                    else if (property.ClrType == typeof(DateTime?))
                    {
                        property.SetValueConverter(nullableUtcConverter);
                    }
                }
            }
        }
    }
}
