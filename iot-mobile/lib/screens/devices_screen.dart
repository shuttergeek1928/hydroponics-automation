import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/theme.dart';
import '../models/models.dart';
import '../services/agronomy_service.dart';
import '../state/hydroflow_provider.dart';
import '../widgets/shared_widgets.dart';

class DevicesScreen extends StatelessWidget {
  const DevicesScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<HydroFlowProvider>();
    final devices = provider.devices;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Devices & Nodes'),
        actions: [
          IconButton(
            icon: const Icon(Icons.refresh_rounded),
            onPressed: provider.refreshAll,
          ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: provider.refreshAll,
        child: devices.isEmpty
            ? ListView(
                padding: const EdgeInsets.all(24),
                children: const [
                  Center(
                    child: Text(
                      'No registered ESP32 or simulator nodes.',
                      style: TextStyle(color: HydroTheme.textMuted),
                    ),
                  ),
                ],
              )
            : ListView.builder(
                padding: const EdgeInsets.all(16),
                itemCount: devices.length,
                itemBuilder: (context, index) {
                  final device = devices[index];
                  final reading = device.latestReading;
                  return Card(
                    margin: const EdgeInsets.only(bottom: 12),
                    child: InkWell(
                      borderRadius: BorderRadius.circular(16),
                      onTap: () => Navigator.push(
                        context,
                        MaterialPageRoute(
                          builder: (_) =>
                              DeviceDetailScreen(deviceId: device.deviceId),
                        ),
                      ),
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Icon(
                                  device.isSimulated
                                      ? Icons.developer_board_rounded
                                      : Icons.memory_rounded,
                                  color: device.isOnline
                                      ? HydroTheme.emerald
                                      : HydroTheme.textSubtle,
                                ),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        device.name,
                                        style: const TextStyle(
                                          fontWeight: FontWeight.w700,
                                          fontSize: 15,
                                        ),
                                      ),
                                      Text(
                                        '${device.deviceId} • ${device.system}',
                                        style: const TextStyle(
                                          fontSize: 12,
                                          color: HydroTheme.textMuted,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                StatusPill(
                                  text: device.isOnline ? 'ONLINE' : 'OFFLINE',
                                  color: device.isOnline
                                      ? HydroTheme.emerald
                                      : HydroTheme.rose,
                                ),
                              ],
                            ),
                            if (reading != null) ...[
                              const SizedBox(height: 12),
                              Wrap(
                                spacing: 14,
                                runSpacing: 6,
                                children: [
                                  _MiniStat('pH', reading.ph.toStringAsFixed(2)),
                                  _MiniStat(
                                    'TDS',
                                    '${reading.tds.toStringAsFixed(0)} ppm',
                                  ),
                                  _MiniStat(
                                    'Temp',
                                    '${reading.temperature.toStringAsFixed(1)}°C',
                                  ),
                                  _MiniStat(
                                    'Water',
                                    '${reading.waterLevel.toStringAsFixed(0)}%',
                                  ),
                                  _MiniStat(
                                    'Pump',
                                    reading.isPumpOn ? 'ON' : 'OFF',
                                  ),
                                  _MiniStat(
                                    'LED',
                                    reading.isLedOn ? 'ON' : 'OFF',
                                  ),
                                ],
                              ),
                            ],
                            const SizedBox(height: 8),
                            Text(
                              'Last seen ${formatRelativeTime(device.lastSeen)}',
                              style: const TextStyle(
                                fontSize: 11,
                                color: HydroTheme.textSubtle,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  );
                },
              ),
      ),
    );
  }
}

class _MiniStat extends StatelessWidget {
  final String label;
  final String value;

  const _MiniStat(this.label, this.value);

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text('$label: ', style: const TextStyle(fontSize: 12, color: HydroTheme.textSubtle)),
        Text(
          value,
          style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
        ),
      ],
    );
  }
}

class DeviceDetailScreen extends StatelessWidget {
  final String deviceId;

  const DeviceDetailScreen({super.key, required this.deviceId});

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<HydroFlowProvider>();
    final device = provider.devices
        .where((d) => d.deviceId == deviceId)
        .firstOrNull;

    if (device == null) {
      return Scaffold(
        appBar: AppBar(title: Text(deviceId)),
        body: const Center(child: Text('Device not found')),
      );
    }

    final reading = device.latestReading;

    return Scaffold(
      appBar: AppBar(
        title: Text(device.name),
        actions: [
          IconButton(
            icon: const Icon(Icons.edit_rounded),
            onPressed: () => _showEditDialog(context, provider, device),
          ),
          IconButton(
            icon: const Icon(Icons.delete_outline_rounded, color: HydroTheme.rose),
            onPressed: () => _confirmDelete(context, provider, device),
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(
                        device.deviceId,
                        style: const TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 16,
                        ),
                      ),
                      StatusPill(
                        text: device.isOnline ? 'ONLINE' : 'OFFLINE',
                        color: device.isOnline
                            ? HydroTheme.emerald
                            : HydroTheme.rose,
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Text('System: ${AgronomyService.systemTypeLabels[device.system] ?? device.system}'),
                  if (device.ipAddress != null) Text('IP: ${device.ipAddress}'),
                  if (device.firmwareVersion != null)
                    Text('Firmware: ${device.firmwareVersion}'),
                  if (device.activeSensors != null)
                    Text('Active Sensors: ${device.activeSensors}'),
                  Text('Last Seen: ${formatRelativeTime(device.lastSeen)}'),
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),
          if (reading != null)
            GridView.count(
              crossAxisCount: 2,
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              crossAxisSpacing: 10,
              mainAxisSpacing: 10,
              childAspectRatio: 1.4,
              children: [
                MetricCard(
                  label: 'pH',
                  value: reading.ph.toStringAsFixed(2),
                  icon: Icons.science_rounded,
                  color: HydroTheme.emerald,
                ),
                MetricCard(
                  label: 'TDS',
                  value: reading.tds.toStringAsFixed(0),
                  unit: 'ppm',
                  icon: Icons.bolt_rounded,
                  color: HydroTheme.teal,
                ),
                MetricCard(
                  label: 'Water Temp',
                  value: reading.temperature.toStringAsFixed(1),
                  unit: '°C',
                  icon: Icons.thermostat_rounded,
                  color: HydroTheme.amber,
                ),
                MetricCard(
                  label: 'Water Level',
                  value: reading.waterLevel.toStringAsFixed(0),
                  unit: '%',
                  icon: Icons.waves_rounded,
                  color: HydroTheme.teal,
                ),
                MetricCard(
                  label: 'Dissolved O₂',
                  value: reading.dissolvedOxygen.toStringAsFixed(1),
                  unit: 'mg/L',
                  icon: Icons.air_rounded,
                  color: HydroTheme.violet,
                ),
                MetricCard(
                  label: 'Root Moisture',
                  value: reading.moisture.toStringAsFixed(0),
                  unit: '%',
                  icon: Icons.grass_rounded,
                  color: HydroTheme.emerald,
                ),
              ],
            ),
        ],
      ),
    );
  }

  Future<void> _showEditDialog(
    BuildContext context,
    HydroFlowProvider provider,
    Device device,
  ) async {
    final nameCtrl = TextEditingController(text: device.name);
    var system = device.system;
    final systems = AgronomyService.systemTypeLabels.keys.toList();
    if (!systems.contains(system)) systems.add(system);

    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Edit Device'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: nameCtrl,
              decoration: const InputDecoration(labelText: 'Device Name'),
            ),
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              initialValue: system,
              decoration: const InputDecoration(labelText: 'System Type'),
              items: systems
                  .map((s) => DropdownMenuItem(value: s, child: Text(s)))
                  .toList(),
              onChanged: (v) {
                if (v != null) system = v;
              },
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () async {
              await provider.renameDevice(
                device.deviceId,
                name: nameCtrl.text.trim().isEmpty
                    ? device.deviceId
                    : nameCtrl.text.trim(),
                system: system,
              );
              if (ctx.mounted) Navigator.pop(ctx);
            },
            child: const Text('Save'),
          ),
        ],
      ),
    );
  }

  Future<void> _confirmDelete(
    BuildContext context,
    HydroFlowProvider provider,
    Device device,
  ) async {
    final confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Delete Device?'),
        content: Text('Remove ${device.name} (${device.deviceId}) from HydroFlow?'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: HydroTheme.rose),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Delete'),
          ),
        ],
      ),
    );
    if (confirm == true && context.mounted) {
      await provider.deleteDevice(device.deviceId);
      if (context.mounted) Navigator.pop(context);
    }
  }
}
