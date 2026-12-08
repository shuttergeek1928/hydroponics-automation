import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/theme.dart';
import '../models/models.dart';
import '../state/hydroflow_provider.dart';
import '../widgets/shared_widgets.dart';

class SchedulesScreen extends StatelessWidget {
  const SchedulesScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<HydroFlowProvider>();
    final schedules = provider.schedules;

    return Scaffold(
      appBar: AppBar(title: const Text('Automation Schedules')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _openAddDialog(context, provider),
        icon: const Icon(Icons.add_rounded),
        label: const Text('New Schedule'),
      ),
      body: RefreshIndicator(
        onRefresh: provider.refreshAll,
        child: schedules.isEmpty
            ? ListView(
                padding: const EdgeInsets.all(24),
                children: const [
                  Center(
                    child: Text(
                      'No schedules configured yet.',
                      style: TextStyle(color: HydroTheme.textMuted),
                    ),
                  ),
                ],
              )
            : ListView.builder(
                padding: const EdgeInsets.fromLTRB(16, 16, 16, 90),
                itemCount: schedules.length,
                itemBuilder: (context, index) {
                  final s = schedules[index];
                  final (icon, color) = switch (s.type) {
                    'lighting' => (Icons.light_mode_rounded, HydroTheme.amber),
                    'nutrient' => (Icons.science_rounded, HydroTheme.violet),
                    _ => (Icons.water_drop_rounded, HydroTheme.teal),
                  };

                  return Card(
                    margin: const EdgeInsets.only(bottom: 10),
                    child: Padding(
                      padding: const EdgeInsets.all(14),
                      child: Row(
                        children: [
                          Container(
                            padding: const EdgeInsets.all(10),
                            decoration: BoxDecoration(
                              color: color.withValues(alpha: 0.16),
                              borderRadius: BorderRadius.circular(12),
                            ),
                            child: Icon(icon, color: color),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  s.name,
                                  style: const TextStyle(
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                                if (s.description.isNotEmpty)
                                  Text(
                                    s.description,
                                    style: const TextStyle(
                                      fontSize: 12,
                                      color: HydroTheme.textMuted,
                                    ),
                                  ),
                                const SizedBox(height: 6),
                                Wrap(
                                  spacing: 6,
                                  runSpacing: 4,
                                  children: [
                                    StatusPill(
                                      text: s.timeEnd != null
                                          ? '${s.timeStart} – ${s.timeEnd}'
                                          : '${s.timeStart} (${s.duration ?? 5}m)',
                                      color: color,
                                    ),
                                    StatusPill(
                                      text: s.targetDevice,
                                      color: HydroTheme.textMuted,
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          ),
                          Column(
                            children: [
                              Switch(
                                value: s.active,
                                onChanged: (val) =>
                                    provider.toggleSchedule(s, val),
                              ),
                              IconButton(
                                icon: const Icon(
                                  Icons.delete_outline_rounded,
                                  size: 20,
                                  color: HydroTheme.rose,
                                ),
                                onPressed: () => provider.deleteSchedule(s.id),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  );
                },
              ),
      ),
    );
  }

  Future<void> _openAddDialog(
    BuildContext context,
    HydroFlowProvider provider,
  ) async {
    final nameCtrl = TextEditingController();
    final descCtrl = TextEditingController();
    final startCtrl = TextEditingController(text: '07:00');
    final endCtrl = TextEditingController(text: '19:00');
    final durationCtrl = TextEditingController(text: '5');
    var type = 'watering';
    var targetDevice = 'all';
    final deviceOptions = [
      'all',
      ...provider.devices.map((d) => d.deviceId),
    ];

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheetState) => Padding(
          padding: EdgeInsets.fromLTRB(
            16,
            20,
            16,
            MediaQuery.of(ctx).viewInsets.bottom + 20,
          ),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'Create Automation Schedule',
                  style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 14),
                TextField(
                  controller: nameCtrl,
                  decoration: const InputDecoration(labelText: 'Schedule Name'),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: descCtrl,
                  decoration: const InputDecoration(labelText: 'Description'),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: type,
                  decoration: const InputDecoration(labelText: 'Type'),
                  items: const [
                    DropdownMenuItem(value: 'watering', child: Text('Watering (Pump)')),
                    DropdownMenuItem(value: 'lighting', child: Text('Lighting (Grow LED)')),
                    DropdownMenuItem(value: 'nutrient', child: Text('Nutrient Dosing')),
                  ],
                  onChanged: (v) {
                    if (v != null) setSheetState(() => type = v);
                  },
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: targetDevice,
                  decoration: const InputDecoration(labelText: 'Target Device'),
                  items: deviceOptions
                      .map((id) => DropdownMenuItem(value: id, child: Text(id)))
                      .toList(),
                  onChanged: (v) {
                    if (v != null) setSheetState(() => targetDevice = v);
                  },
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: startCtrl,
                        decoration:
                            const InputDecoration(labelText: 'Start (HH:mm)'),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: type == 'lighting'
                          ? TextField(
                              controller: endCtrl,
                              decoration: const InputDecoration(
                                labelText: 'End (HH:mm)',
                              ),
                            )
                          : TextField(
                              controller: durationCtrl,
                              keyboardType: TextInputType.number,
                              decoration: const InputDecoration(
                                labelText: 'Duration (min)',
                              ),
                            ),
                    ),
                  ],
                ),
                const SizedBox(height: 16),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton(
                    onPressed: () async {
                      if (nameCtrl.text.trim().isEmpty) return;
                      await provider.createSchedule(
                        AutomationSchedule(
                          id: '',
                          name: nameCtrl.text.trim(),
                          description: descCtrl.text.trim(),
                          type: type,
                          timeStart: startCtrl.text.trim(),
                          timeEnd:
                              type == 'lighting' ? endCtrl.text.trim() : null,
                          duration: type != 'lighting'
                              ? int.tryParse(durationCtrl.text.trim()) ?? 5
                              : null,
                          active: true,
                          targetDevice: targetDevice,
                        ),
                      );
                      if (ctx.mounted) Navigator.pop(ctx);
                    },
                    child: const Text('Save Schedule'),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
