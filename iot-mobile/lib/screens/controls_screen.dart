import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/theme.dart';
import '../models/models.dart';
import '../state/hydroflow_provider.dart';
import '../widgets/shared_widgets.dart';

class ControlsScreen extends StatefulWidget {
  const ControlsScreen({super.key});

  @override
  State<ControlsScreen> createState() => _ControlsScreenState();
}

class _ControlsScreenState extends State<ControlsScreen> {
  String? _selectedDeviceId;
  double _pumpDurationSec = 15;
  double _sensorIntervalSec = 2;
  bool _sending = false;

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<HydroFlowProvider>();
    final devices = provider.devices;

    Device? selected;
    if (devices.isNotEmpty) {
      selected = devices.firstWhere(
        (d) => d.deviceId == _selectedDeviceId,
        orElse: () => devices.first,
      );
    }

    final latest = selected?.latestReading;
    final queue = provider.commandsQueue;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Actuator Controls'),
        actions: [
          Padding(
            padding: const EdgeInsets.only(right: 12),
            child: ConnectionBadge(status: provider.connectionStatus),
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (devices.isEmpty)
            const Card(
              child: Padding(
                padding: EdgeInsets.all(20),
                child: Text('No devices available to control yet.'),
              ),
            )
          else ...[
            DropdownButtonFormField<String>(
              initialValue: selected?.deviceId,
              decoration: const InputDecoration(
                labelText: 'Target ESP32 / Node',
              ),
              items: devices
                  .map(
                    (d) => DropdownMenuItem(
                      value: d.deviceId,
                      child: Text(
                        '${d.name} (${d.isOnline ? 'Online' : 'Offline'})',
                      ),
                    ),
                  )
                  .toList(),
              onChanged: (v) => setState(() => _selectedDeviceId = v),
            ),
            const SizedBox(height: 16),

            // Grow LED Control
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Row(
                  children: [
                    Container(
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: HydroTheme.amber.withValues(alpha: 0.16),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: const Icon(
                        Icons.light_mode_rounded,
                        color: HydroTheme.amber,
                      ),
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text(
                            'Grow / Status LED (GPIO 2)',
                            style: TextStyle(fontWeight: FontWeight.w600),
                          ),
                          Text(
                            latest?.isLedOn == true ? 'Currently ON' : 'Currently OFF',
                            style: const TextStyle(
                              fontSize: 12,
                              color: HydroTheme.textMuted,
                            ),
                          ),
                        ],
                      ),
                    ),
                    Switch(
                      value: latest?.isLedOn ?? false,
                      activeThumbColor: HydroTheme.amber,
                      onChanged: _sending || selected == null
                          ? null
                          : (val) => _dispatch(
                                provider,
                                selected!.deviceId,
                                'led',
                                val ? 'on' : 'off',
                              ),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 10),

            // Peristaltic Pump Control
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Container(
                          padding: const EdgeInsets.all(10),
                          decoration: BoxDecoration(
                            color: HydroTheme.teal.withValues(alpha: 0.16),
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: const Icon(
                            Icons.water_drop_rounded,
                            color: HydroTheme.teal,
                          ),
                        ),
                        const SizedBox(width: 14),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              const Text(
                                'Peristaltic Pump Relay (GPIO 26)',
                                style: TextStyle(fontWeight: FontWeight.w600),
                              ),
                              Text(
                                latest?.isPumpOn == true
                                    ? 'Currently RUNNING'
                                    : 'Currently IDLE',
                                style: const TextStyle(
                                  fontSize: 12,
                                  color: HydroTheme.textMuted,
                                ),
                              ),
                            ],
                          ),
                        ),
                        Switch(
                          value: latest?.isPumpOn ?? false,
                          activeThumbColor: HydroTheme.teal,
                          onChanged: _sending || selected == null
                              ? null
                              : (val) => _dispatch(
                                    provider,
                                    selected!.deviceId,
                                    'pump',
                                    val ? 'on' : 'off',
                                  ),
                        ),
                      ],
                    ),
                    const Divider(height: 24),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Text(
                          'Timed Dosing Pulse',
                          style: TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        Text(
                          '${_pumpDurationSec.round()} seconds',
                          style: const TextStyle(
                            color: HydroTheme.teal,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ],
                    ),
                    Slider(
                      value: _pumpDurationSec,
                      min: 5,
                      max: 300,
                      divisions: 59,
                      activeColor: HydroTheme.teal,
                      onChanged: (v) => setState(() => _pumpDurationSec = v),
                    ),
                    Wrap(
                      spacing: 8,
                      children: [10, 30, 60, 120]
                          .map(
                            (sec) => ChoiceChip(
                              label: Text('${sec}s'),
                              selected: _pumpDurationSec.round() == sec,
                              onSelected: (_) => setState(
                                () => _pumpDurationSec = sec.toDouble(),
                              ),
                            ),
                          )
                          .toList(),
                    ),
                    const SizedBox(height: 12),
                    SizedBox(
                      width: double.infinity,
                      child: FilledButton.icon(
                        onPressed: _sending || selected == null
                            ? null
                            : () => _dispatch(
                                  provider,
                                  selected!.deviceId,
                                  'pump_duration',
                                  '${_pumpDurationSec.round()}',
                                ),
                        icon: const Icon(Icons.play_arrow_rounded),
                        label: Text(
                          'Run Timed Dose (${_pumpDurationSec.round()}s)',
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 10),

            // System & Polling Controls
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Node Maintenance & Telemetry Interval',
                      style: TextStyle(fontWeight: FontWeight.w600),
                    ),
                    const SizedBox(height: 8),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Text(
                          'Sensor Polling Interval',
                          style: TextStyle(fontSize: 12, color: HydroTheme.textMuted),
                        ),
                        Text(
                          '${_sensorIntervalSec.round()}s',
                          style: const TextStyle(fontWeight: FontWeight.w600),
                        ),
                      ],
                    ),
                    Slider(
                      value: _sensorIntervalSec,
                      min: 1,
                      max: 60,
                      divisions: 59,
                      onChanged: (v) => setState(() => _sensorIntervalSec = v),
                    ),
                    Row(
                      children: [
                        Expanded(
                          child: FilledButton.tonalIcon(
                            onPressed: _sending || selected == null
                                ? null
                                : () => _dispatch(
                                      provider,
                                      selected!.deviceId,
                                      'sensor_interval',
                                      'adaptive',
                                    ),
                            icon: const Icon(Icons.auto_mode_rounded, size: 18),
                            label: const Text('Adaptive (30s/2s)'),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: OutlinedButton.icon(
                            onPressed: _sending || selected == null
                                ? null
                                : () => _dispatch(
                                      provider,
                                      selected!.deviceId,
                                      'sensor_interval',
                                      '${_sensorIntervalSec.round()}',
                                    ),
                            icon: const Icon(Icons.timer_outlined, size: 18),
                            label: Text('Fixed ${_sensorIntervalSec.round()}s'),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    SizedBox(
                      width: double.infinity,
                      child: OutlinedButton.icon(
                        style: OutlinedButton.styleFrom(
                          foregroundColor: HydroTheme.rose,
                        ),
                        onPressed: _sending || selected == null
                            ? null
                            : () => _dispatch(
                                  provider,
                                  selected!.deviceId,
                                  'restart',
                                  'now',
                                ),
                        icon: const Icon(Icons.restart_alt_rounded, size: 18),
                        label: const Text('Restart ESP32'),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],

          const SizedBox(height: 20),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              const Text(
                'Command Queue & History',
                style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
              ),
              if (queue.isNotEmpty)
                TextButton(
                  onPressed: () => provider.clearCommandsQueue(),
                  child: const Text('Clear'),
                ),
            ],
          ),
          const SizedBox(height: 8),
          if (queue.isEmpty)
            const Card(
              child: Padding(
                padding: EdgeInsets.all(16),
                child: Text(
                  'No recent commands in queue.',
                  style: TextStyle(color: HydroTheme.textMuted),
                ),
              ),
            )
          else
            ...queue.take(20).map((cmd) {
              final statusColor = switch (cmd.status) {
                'Executed' => HydroTheme.emerald,
                'Failed' => HydroTheme.rose,
                'Sent' => HydroTheme.teal,
                _ => HydroTheme.amber,
              };
              return Card(
                margin: const EdgeInsets.only(bottom: 8),
                child: ListTile(
                  dense: true,
                  title: Text(
                    '${cmd.commandType.toUpperCase()} → ${cmd.commandValue}',
                    style: const TextStyle(fontWeight: FontWeight.w600),
                  ),
                  subtitle: Text(
                    '${cmd.deviceId} • ${formatRelativeTime(cmd.createdAt)}'
                    '${cmd.response != null ? ' • ${cmd.response}' : ''}',
                  ),
                  trailing: StatusPill(text: cmd.status, color: statusColor),
                ),
              );
            }),
        ],
      ),
    );
  }

  Future<void> _dispatch(
    HydroFlowProvider provider,
    String deviceId,
    String type,
    String value,
  ) async {
    setState(() => _sending = true);
    try {
      await provider.sendCommand(
        deviceId,
        commandType: type,
        commandValue: value,
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Sent $type ($value) to $deviceId')),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: HydroTheme.rose,
            content: Text('Failed to send command: $e'),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }
}
