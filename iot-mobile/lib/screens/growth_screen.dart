import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';
import '../core/theme.dart';
import '../state/hydroflow_provider.dart';
import '../widgets/shared_widgets.dart';

class GrowthScreen extends StatelessWidget {
  const GrowthScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<HydroFlowProvider>();
    final logs = provider.growthObservations;

    return Scaffold(
      appBar: AppBar(title: const Text('Growth Observations')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _openAddLogSheet(context, provider),
        icon: const Icon(Icons.add_rounded),
        label: const Text('Log Observation'),
      ),
      body: RefreshIndicator(
        onRefresh: provider.refreshAll,
        child: logs.isEmpty
            ? ListView(
                padding: const EdgeInsets.all(24),
                children: const [
                  Center(
                    child: Text(
                      'No growth observations recorded yet.',
                      style: TextStyle(color: HydroTheme.textMuted),
                    ),
                  ),
                ],
              )
            : ListView.builder(
                padding: const EdgeInsets.fromLTRB(16, 16, 16, 90),
                itemCount: logs.length,
                itemBuilder: (context, index) {
                  final obs = logs[index];
                  final healthColor = switch (obs.health) {
                    'Excellent' => HydroTheme.emerald,
                    'Good' => HydroTheme.teal,
                    'Fair' => HydroTheme.amber,
                    _ => HydroTheme.rose,
                  };
                  return Card(
                    margin: const EdgeInsets.only(bottom: 10),
                    child: Padding(
                      padding: const EdgeInsets.all(14),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Expanded(
                                child: Text(
                                  obs.plantName,
                                  style: const TextStyle(
                                    fontWeight: FontWeight.w700,
                                    fontSize: 15,
                                  ),
                                ),
                              ),
                              StatusPill(text: obs.health, color: healthColor),
                              IconButton(
                                icon: const Icon(
                                  Icons.delete_outline_rounded,
                                  size: 18,
                                  color: HydroTheme.rose,
                                ),
                                onPressed: () =>
                                    provider.deleteGrowthObservation(obs.id),
                              ),
                            ],
                          ),
                          Wrap(
                            spacing: 10,
                            children: [
                              Text(
                                'Date: ${obs.date}',
                                style: const TextStyle(
                                  fontSize: 12,
                                  color: HydroTheme.textMuted,
                                ),
                              ),
                              Text(
                                'Stage: ${obs.stage}',
                                style: const TextStyle(
                                  fontSize: 12,
                                  color: HydroTheme.textMuted,
                                ),
                              ),
                              if (obs.heightCm != null)
                                Text(
                                  'Height: ${obs.heightCm!.toStringAsFixed(1)} cm',
                                  style: const TextStyle(
                                    fontSize: 12,
                                    color: HydroTheme.textMuted,
                                  ),
                                ),
                            ],
                          ),
                          if (obs.notes.isNotEmpty) ...[
                            const SizedBox(height: 8),
                            Text(
                              obs.notes,
                              style: const TextStyle(fontSize: 13),
                            ),
                          ],
                        ],
                      ),
                    ),
                  );
                },
              ),
      ),
    );
  }

  Future<void> _openAddLogSheet(
    BuildContext context,
    HydroFlowProvider provider,
  ) async {
    final plantCtrl = TextEditingController();
    final heightCtrl = TextEditingController();
    final notesCtrl = TextEditingController();
    var stage = 'Vegetative';
    var health = 'Good';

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
                  'New Growth Observation',
                  style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 14),
                TextField(
                  controller: plantCtrl,
                  decoration:
                      const InputDecoration(labelText: 'Plant / Zone Name'),
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: DropdownButtonFormField<String>(
                        initialValue: stage,
                        decoration: const InputDecoration(labelText: 'Stage'),
                        items: const [
                          'Seedling',
                          'Vegetative',
                          'Flowering',
                          'Fruiting',
                          'Harvest',
                        ]
                            .map((s) =>
                                DropdownMenuItem(value: s, child: Text(s)))
                            .toList(),
                        onChanged: (v) {
                          if (v != null) setSheetState(() => stage = v);
                        },
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: DropdownButtonFormField<String>(
                        initialValue: health,
                        decoration: const InputDecoration(labelText: 'Health'),
                        items: const ['Excellent', 'Good', 'Fair', 'Poor']
                            .map((h) =>
                                DropdownMenuItem(value: h, child: Text(h)))
                            .toList(),
                        onChanged: (v) {
                          if (v != null) setSheetState(() => health = v);
                        },
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: heightCtrl,
                  keyboardType:
                      const TextInputType.numberWithOptions(decimal: true),
                  decoration: const InputDecoration(
                    labelText: 'Canopy Height (cm, optional)',
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: notesCtrl,
                  maxLines: 3,
                  decoration: const InputDecoration(labelText: 'Field Notes'),
                ),
                const SizedBox(height: 16),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton(
                    onPressed: () async {
                      if (plantCtrl.text.trim().isEmpty) return;
                      await provider.addGrowthObservation(
                        date: DateFormat('yyyy-MM-dd').format(DateTime.now()),
                        plantName: plantCtrl.text.trim(),
                        stage: stage,
                        heightCm: double.tryParse(heightCtrl.text.trim()),
                        health: health,
                        notes: notesCtrl.text.trim(),
                      );
                      if (ctx.mounted) Navigator.pop(ctx);
                    },
                    child: const Text('Save Observation'),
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
