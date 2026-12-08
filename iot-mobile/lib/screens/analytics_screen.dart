import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/theme.dart';
import '../models/models.dart';
import '../state/hydroflow_provider.dart';
import '../widgets/telemetry_chart.dart';

class AnalyticsScreen extends StatefulWidget {
  const AnalyticsScreen({super.key});

  @override
  State<AnalyticsScreen> createState() => _AnalyticsScreenState();
}

class _AnalyticsScreenState extends State<AnalyticsScreen> {
  String? _selectedDeviceId;
  int _hours = 24;
  bool _loading = false;
  List<SensorReading> _history = [];

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _loadHistory());
  }

  Future<void> _loadHistory() async {
    final provider = context.read<HydroFlowProvider>();
    if (provider.devices.isEmpty) return;
    final devId = _selectedDeviceId ?? provider.devices.first.deviceId;
    setState(() {
      _selectedDeviceId = devId;
      _loading = true;
    });
    try {
      final data = await provider.fetchDeviceHistory(devId, hours: _hours);
      data.sort((a, b) => a.timestamp.compareTo(b.timestamp));
      if (mounted) setState(() => _history = data);
    } catch (_) {
      final fallback = provider.devices
          .where((d) => d.deviceId == devId)
          .firstOrNull
          ?.sensorReadings
          .reversed
          .toList();
      if (mounted) setState(() => _history = fallback ?? []);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<HydroFlowProvider>();
    final devices = provider.devices;
    final settings = provider.settings;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Telemetry Analytics'),
        actions: [
          IconButton(
            icon: const Icon(Icons.refresh_rounded),
            onPressed: _loadHistory,
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (devices.isNotEmpty) ...[
            DropdownButtonFormField<String>(
              initialValue: _selectedDeviceId ?? devices.first.deviceId,
              decoration: const InputDecoration(labelText: 'Node'),
              items: devices
                  .map(
                    (d) => DropdownMenuItem(
                      value: d.deviceId,
                      child: Text(d.name),
                    ),
                  )
                  .toList(),
              onChanged: (v) {
                setState(() => _selectedDeviceId = v);
                _loadHistory();
              },
            ),
            const SizedBox(height: 12),
            SegmentedButton<int>(
              segments: const [
                ButtonSegment(value: 1, label: Text('1h')),
                ButtonSegment(value: 6, label: Text('6h')),
                ButtonSegment(value: 24, label: Text('24h')),
                ButtonSegment(value: 72, label: Text('72h')),
              ],
              selected: {_hours},
              onSelectionChanged: (s) {
                setState(() => _hours = s.first);
                _loadHistory();
              },
            ),
            const SizedBox(height: 16),
          ],
          if (_loading)
            const Padding(
              padding: EdgeInsets.all(32),
              child: Center(child: CircularProgressIndicator()),
            )
          else ...[
            TelemetryLineChart(
              title: 'Reservoir pH',
              unit: 'pH',
              values: _history.map((r) => r.ph).toList(),
              color: HydroTheme.emerald,
              targetMin: settings.phMin,
              targetMax: settings.phMax,
            ),
            TelemetryLineChart(
              title: 'Nutrient TDS',
              unit: 'ppm',
              values: _history.map((r) => r.tds).toList(),
              color: HydroTheme.teal,
              targetMin: settings.tdsMin,
              targetMax: settings.tdsMax,
            ),
            TelemetryLineChart(
              title: 'Water Temperature',
              unit: '°C',
              values: _history.map((r) => r.temperature).toList(),
              color: HydroTheme.amber,
              targetMin: settings.tempMin,
              targetMax: settings.tempMax,
            ),
            TelemetryLineChart(
              title: 'Water Level',
              unit: '%',
              values: _history.map((r) => r.waterLevel).toList(),
              color: HydroTheme.violet,
              targetMin: settings.waterLevelMin,
              targetMax: 100,
            ),
          ],
        ],
      ),
    );
  }
}
