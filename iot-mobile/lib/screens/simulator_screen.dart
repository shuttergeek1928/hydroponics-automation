import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/theme.dart';
import '../models/models.dart';
import '../state/hydroflow_provider.dart';
import '../widgets/shared_widgets.dart';

class SimulatorScreen extends StatefulWidget {
  const SimulatorScreen({super.key});

  @override
  State<SimulatorScreen> createState() => _SimulatorScreenState();
}

class _SimulatorScreenState extends State<SimulatorScreen> {
  String? _selectedDeviceId;

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<HydroFlowProvider>();
    final nodes = provider.simulatorNodes;

    SimulatedNodeState? node;
    if (nodes.isNotEmpty) {
      node = nodes.firstWhere(
        (n) => n.deviceId == _selectedDeviceId,
        orElse: () => nodes.first,
      );
    }

    final logs = node != null
        ? provider.serialLogs
            .where((l) => l.deviceId == node!.deviceId)
            .take(30)
            .toList()
        : provider.serialLogs.take(30).toList();

    return Scaffold(
      appBar: AppBar(
        title: const Text('Virtual Hardware Lab'),
        actions: [
          IconButton(
            icon: const Icon(Icons.refresh_rounded),
            onPressed: provider.refreshAll,
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (nodes.isEmpty)
            const Card(
              child: Padding(
                padding: EdgeInsets.all(20),
                child: Text(
                  'No virtual ESP32 simulator nodes reported by the backend.',
                  style: TextStyle(color: HydroTheme.textMuted),
                ),
              ),
            )
          else if (node != null) ...[
            DropdownButtonFormField<String>(
              initialValue: node.deviceId,
              decoration: const InputDecoration(labelText: 'Virtual Node'),
              items: nodes
                  .map(
                    (n) => DropdownMenuItem(
                      value: n.deviceId,
                      child: Text('${n.name} (${n.deviceId})'),
                    ),
                  )
                  .toList(),
              onChanged: (v) => setState(() => _selectedDeviceId = v),
            ),
            const SizedBox(height: 12),

            // Run controls
            Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                          'TX: ${node.txCount} • RX: ${node.rxCommandCount}',
                          style: const TextStyle(
                            fontSize: 12,
                            color: HydroTheme.textMuted,
                          ),
                        ),
                        StatusPill(
                          text: node.isRunning ? 'RUNNING' : 'STOPPED',
                          color: node.isRunning
                              ? HydroTheme.emerald
                              : HydroTheme.amber,
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        Expanded(
                          child: FilledButton.icon(
                            onPressed: () => node!.isRunning
                                ? provider.stopSimulator(node.deviceId)
                                : provider.startSimulator(node.deviceId),
                            icon: Icon(
                              node.isRunning
                                  ? Icons.stop_rounded
                                  : Icons.play_arrow_rounded,
                            ),
                            label: Text(node.isRunning ? 'Stop' : 'Start'),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: OutlinedButton.icon(
                            onPressed: () =>
                                provider.triggerSimulatorSample(node!.deviceId),
                            icon: const Icon(Icons.bolt_rounded),
                            label: const Text('Push Sample'),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 12),

            // Fault Injection Presets
            Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Fault & Scenario Presets',
                      style: TextStyle(fontWeight: FontWeight.w700),
                    ),
                    const SizedBox(height: 10),
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        _presetChip(provider, node.deviceId, 'optimal', 'Optimal'),
                        _presetChip(provider, node.deviceId, 'ph_crash', 'pH Crash'),
                        _presetChip(
                          provider,
                          node.deviceId,
                          'nutrient_burn',
                          'Nutrient Burn',
                        ),
                        _presetChip(provider, node.deviceId, 'low_water', 'Low Water'),
                        _presetChip(provider, node.deviceId, 'tds_only', 'TDS Only'),
                      ],
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 12),

            // Live Sensor Sliders
            Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Virtual Pin Overrides',
                      style: TextStyle(fontWeight: FontWeight.w700),
                    ),
                    const SizedBox(height: 8),
                    _pinSlider(
                      label: 'pH',
                      value: node.ph.clamp(3.0, 9.0),
                      min: 3.0,
                      max: 9.0,
                      display: node.ph.toStringAsFixed(2),
                      onChangeEnd: (v) => provider.patchSimulatorPins(
                        node!.deviceId,
                        {'ph': v, 'pushImmediately': true},
                      ),
                    ),
                    _pinSlider(
                      label: 'TDS (ppm)',
                      value: node.tds.clamp(0.0, 2500.0),
                      min: 0.0,
                      max: 2500.0,
                      display: '${node.tds.round()} ppm',
                      onChangeEnd: (v) => provider.patchSimulatorPins(
                        node!.deviceId,
                        {'tds': v, 'pushImmediately': true},
                      ),
                    ),
                    _pinSlider(
                      label: 'Water Level (%)',
                      value: node.waterLevel.clamp(0.0, 100.0),
                      min: 0.0,
                      max: 100.0,
                      display: '${node.waterLevel.round()}%',
                      onChangeEnd: (v) => provider.patchSimulatorPins(
                        node!.deviceId,
                        {'waterLevel': v, 'pushImmediately': true},
                      ),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 16),

            // Serial Monitor
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                const Text(
                  'Serial Monitor',
                  style: TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
                ),
                TextButton(
                  onPressed: () => provider.clearSimulatorLogs(node!.deviceId),
                  child: const Text('Clear Logs'),
                ),
              ],
            ),
            Card(
              color: Colors.black,
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: logs.isEmpty
                    ? const Text(
                        'No serial output yet.',
                        style: TextStyle(
                          fontFamily: 'monospace',
                          fontSize: 11,
                          color: Colors.white54,
                        ),
                      )
                    : Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: logs
                            .map(
                              (l) => Padding(
                                padding: const EdgeInsets.only(bottom: 4),
                                child: Text(
                                  '[${l.level}] ${l.line}',
                                  style: TextStyle(
                                    fontFamily: 'monospace',
                                    fontSize: 11,
                                    color: switch (l.level) {
                                      'ERR' => HydroTheme.rose,
                                      'WARN' => HydroTheme.amber,
                                      'CMD' || 'RELAY' => HydroTheme.teal,
                                      _ => HydroTheme.emerald,
                                    },
                                  ),
                                ),
                              ),
                            )
                            .toList(),
                      ),
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _presetChip(
    HydroFlowProvider provider,
    String deviceId,
    String key,
    String label,
  ) {
    return ActionChip(
      label: Text(label),
      onPressed: () => provider.applySimulatorPreset(deviceId, key),
    );
  }

  Widget _pinSlider({
    required String label,
    required double value,
    required double min,
    required double max,
    required String display,
    required ValueChanged<double> onChangeEnd,
  }) {
    return Column(
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text(label, style: const TextStyle(fontSize: 12)),
            Text(display, style: const TextStyle(fontWeight: FontWeight.w600)),
          ],
        ),
        Slider(
          value: value,
          min: min,
          max: max,
          onChanged: (_) {},
          onChangeEnd: onChangeEnd,
        ),
      ],
    );
  }
}
