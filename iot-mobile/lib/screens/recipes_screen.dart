import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/theme.dart';
import '../models/models.dart';
import '../services/agronomy_service.dart';
import '../state/hydroflow_provider.dart';
import '../widgets/shared_widgets.dart';

class RecipesScreen extends StatefulWidget {
  const RecipesScreen({super.key});

  @override
  State<RecipesScreen> createState() => _RecipesScreenState();
}

class _RecipesScreenState extends State<RecipesScreen> {
  double _calcTempC = 24.0;
  double _calcHumidity = 65.0;
  String _selectedCropId = AgronomyService.cropProfiles.first.id;

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<HydroFlowProvider>();
    final vpd = AgronomyService.calculateVpd(_calcTempC, _calcHumidity);
    final crop = AgronomyService.cropProfiles.firstWhere(
      (c) => c.id == _selectedCropId,
      orElse: () => AgronomyService.cropProfiles.first,
    );

    final vpdColor = switch (vpd.status) {
      'optimal' => HydroTheme.emerald,
      'warning' => HydroTheme.amber,
      _ => HydroTheme.rose,
    };

    return Scaffold(
      appBar: AppBar(title: const Text('Crop Recipes & VPD')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          // Interactive VPD Calculator
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text(
                        'Leaf-to-Air VPD Calculator',
                        style: TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 15,
                        ),
                      ),
                      StatusPill(
                        text: '${vpd.vpdKpa.toStringAsFixed(2)} kPa',
                        color: vpdColor,
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Text(
                    vpd.zoneLabel,
                    style: TextStyle(
                      color: vpdColor,
                      fontWeight: FontWeight.w600,
                      fontSize: 13,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    vpd.recommendation,
                    style: const TextStyle(fontSize: 12, color: HydroTheme.textMuted),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text('Ambient Temp', style: TextStyle(fontSize: 12)),
                      Text('${_calcTempC.toStringAsFixed(1)} °C'),
                    ],
                  ),
                  Slider(
                    value: _calcTempC,
                    min: 12,
                    max: 38,
                    divisions: 52,
                    onChanged: (v) => setState(() => _calcTempC = v),
                  ),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text('Relative Humidity',
                          style: TextStyle(fontSize: 12)),
                      Text('${_calcHumidity.round()} %'),
                    ],
                  ),
                  Slider(
                    value: _calcHumidity,
                    min: 20,
                    max: 98,
                    divisions: 78,
                    onChanged: (v) => setState(() => _calcHumidity = v),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),

          // Crop Selector
          const Text(
            'Crop Phenology Recipes',
            style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 8),
          DropdownButtonFormField<String>(
            initialValue: crop.id,
            decoration: const InputDecoration(labelText: 'Select Crop Profile'),
            items: AgronomyService.cropProfiles
                .map(
                  (c) => DropdownMenuItem(
                    value: c.id,
                    child: Text('${c.name} (${c.category})'),
                  ),
                )
                .toList(),
            onChanged: (v) {
              if (v != null) setState(() => _selectedCropId = v);
            },
          ),
          const SizedBox(height: 10),
          Text(
            crop.description,
            style: const TextStyle(fontSize: 12, color: HydroTheme.textMuted),
          ),
          const SizedBox(height: 12),

          ...crop.stages.map(
            (stage) => Card(
              margin: const EdgeInsets.only(bottom: 12),
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                          stage.stage,
                          style: const TextStyle(
                            fontWeight: FontWeight.w700,
                            fontSize: 15,
                          ),
                        ),
                        StatusPill(
                          text: 'VPD ${stage.vpdMin}–${stage.vpdMax} kPa',
                          color: HydroTheme.emerald,
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Wrap(
                      spacing: 12,
                      runSpacing: 6,
                      children: [
                        Text(
                          'pH ${stage.phMin}–${stage.phMax}',
                          style: const TextStyle(fontSize: 12),
                        ),
                        Text(
                          'TDS ${stage.tdsMin.round()}–${stage.tdsMax.round()} ppm',
                          style: const TextStyle(fontSize: 12),
                        ),
                        Text(
                          'EC ${stage.ecMin}–${stage.ecMax} mS/cm',
                          style: const TextStyle(fontSize: 12),
                        ),
                        Text(
                          'Temp ${stage.tempMin.round()}–${stage.tempMax.round()}°C',
                          style: const TextStyle(fontSize: 12),
                        ),
                        Text(
                          'DLI ${stage.dliRange}',
                          style: const TextStyle(fontSize: 12),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Text(
                      stage.fertigationStrategy,
                      style:
                          const TextStyle(fontSize: 12, color: HydroTheme.textMuted),
                    ),
                    const SizedBox(height: 10),
                    Align(
                      alignment: Alignment.centerRight,
                      child: OutlinedButton.icon(
                        onPressed: () =>
                            _applyStageTargets(context, provider, crop, stage),
                        icon: const Icon(Icons.tune_rounded, size: 16),
                        label: const Text('Apply Thresholds to Backend'),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _applyStageTargets(
    BuildContext context,
    HydroFlowProvider provider,
    CropProfile crop,
    CropStageRecipe stage,
  ) async {
    try {
      final updated = provider.settings.copyWith(
        phMin: stage.phMin,
        phMax: stage.phMax,
        tdsMin: stage.tdsMin,
        tdsMax: stage.tdsMax,
        tempMin: stage.tempMin,
        tempMax: stage.tempMax,
        waterLevelMin: stage.waterLevelMin,
        humidityMin: stage.humidityMin,
        humidityMax: stage.humidityMax,
      );
      await provider.saveSettings(updated);
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Applied ${crop.name} (${stage.stage}) targets!'),
          ),
        );
      }
    } catch (e) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: HydroTheme.rose,
            content: Text('Failed to apply recipe: $e'),
          ),
        );
      }
    }
  }
}
