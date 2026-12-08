using System.Diagnostics.Metrics;

namespace IoTBackend.Services
{
    internal static class PerformanceMetrics
    {
        private static readonly Meter Meter = new("IoTBackend.Performance", "1.0");

        internal static readonly Histogram<double> TelemetryDuration = Meter.CreateHistogram<double>(
            "hydroflow.telemetry.duration", "ms", "Successful telemetry processing duration.");
        internal static readonly Histogram<double> TelemetrySaveDuration = Meter.CreateHistogram<double>(
            "hydroflow.telemetry.save.duration", "ms", "Telemetry and command changes database save duration.");
        internal static readonly Histogram<double> TelemetryStatsDuration = Meter.CreateHistogram<double>(
            "hydroflow.telemetry.stats.duration", "ms", "Statistics computation and broadcast duration after telemetry.");
        internal static readonly Histogram<double> CommandDeliveryDelay = Meter.CreateHistogram<double>(
            "hydroflow.command.delivery.delay", "ms", "Time from command creation to first delivery.");
        internal static readonly Histogram<double> CommandConfirmationDelay = Meter.CreateHistogram<double>(
            "hydroflow.command.confirmation.delay", "ms", "Time from command creation to confirmation.");
        internal static readonly Counter<long> StatsCacheHits = Meter.CreateCounter<long>(
            "hydroflow.telemetry.stats.coalesced", description: "Telemetry readings that reused a recent stats computation.");
        internal static readonly UpDownCounter<int> DeviceSockets = Meter.CreateUpDownCounter<int>(
            "hydroflow.device.sockets", description: "Connected device WebSocket sessions.");
    }
}
