import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/config.dart';
import '../core/theme.dart';
import '../models/models.dart';
import '../state/hydroflow_provider.dart';
import '../widgets/shared_widgets.dart';

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key});

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  late TextEditingController _urlCtrl;
  late TextEditingController _phOffsetCtrl;
  late TextEditingController _tdsFactorCtrl;
  late TextEditingController _phMinCtrl;
  late TextEditingController _phMaxCtrl;
  late TextEditingController _tdsMinCtrl;
  late TextEditingController _tdsMaxCtrl;
  late TextEditingController _tempMinCtrl;
  late TextEditingController _tempMaxCtrl;
  late TextEditingController _waterMinCtrl;
  late TextEditingController _humMinCtrl;
  late TextEditingController _humMaxCtrl;

  bool _testingHealth = false;
  bool? _healthOk;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    final provider = context.read<HydroFlowProvider>();
    final s = provider.settings;
    _urlCtrl = TextEditingController(text: provider.baseUrl);
    _phOffsetCtrl = TextEditingController(text: s.calibrationPhOffset.toString());
    _tdsFactorCtrl = TextEditingController(text: s.calibrationTdsFactor.toString());
    _phMinCtrl = TextEditingController(text: s.phMin.toString());
    _phMaxCtrl = TextEditingController(text: s.phMax.toString());
    _tdsMinCtrl = TextEditingController(text: s.tdsMin.toString());
    _tdsMaxCtrl = TextEditingController(text: s.tdsMax.toString());
    _tempMinCtrl = TextEditingController(text: s.tempMin.toString());
    _tempMaxCtrl = TextEditingController(text: s.tempMax.toString());
    _waterMinCtrl = TextEditingController(text: s.waterLevelMin.toString());
    _humMinCtrl = TextEditingController(text: s.humidityMin.toString());
    _humMaxCtrl = TextEditingController(text: s.humidityMax.toString());
  }

  @override
  void dispose() {
    _urlCtrl.dispose();
    _phOffsetCtrl.dispose();
    _tdsFactorCtrl.dispose();
    _phMinCtrl.dispose();
    _phMaxCtrl.dispose();
    _tdsMinCtrl.dispose();
    _tdsMaxCtrl.dispose();
    _tempMinCtrl.dispose();
    _tempMaxCtrl.dispose();
    _waterMinCtrl.dispose();
    _humMinCtrl.dispose();
    _humMaxCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<HydroFlowProvider>();

    return Scaffold(
      appBar: AppBar(title: const Text('Settings & Calibration')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          // Azure Backend Connection Card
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
                        'Azure Cloud Backend',
                        style: TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 15,
                        ),
                      ),
                      ConnectionBadge(status: provider.connectionStatus),
                    ],
                  ),
                  const SizedBox(height: 8),
                  const Text(
                    'Enter your hosted Azure App Service HTTPS URL (e.g. https://hydroflow-iot-001.azurewebsites.net).',
                    style: TextStyle(fontSize: 12, color: HydroTheme.textMuted),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: _urlCtrl,
                    keyboardType: TextInputType.url,
                    decoration: const InputDecoration(
                      labelText: 'Azure App Service URL',
                      hintText: 'https://your-app.azurewebsites.net',
                      prefixIcon: Icon(Icons.cloud_outlined),
                    ),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: OutlinedButton.icon(
                          onPressed: _testingHealth ? null : _testConnection,
                          icon: _testingHealth
                              ? const SizedBox(
                                  width: 14,
                                  height: 14,
                                  child: CircularProgressIndicator(strokeWidth: 2),
                                )
                              : const Icon(Icons.health_and_safety_outlined,
                                  size: 18),
                          label: const Text('Test /health'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: FilledButton.icon(
                          onPressed: _applyAzureUrl,
                          icon: const Icon(Icons.link_rounded, size: 18),
                          label: const Text('Connect'),
                        ),
                      ),
                    ],
                  ),
                  if (_healthOk != null) ...[
                    const SizedBox(height: 8),
                    Text(
                      _healthOk!
                          ? 'Healthy — Azure API responded 200 OK.'
                          : 'Unreachable — verify the HTTPS URL and Azure App Service status.',
                      style: TextStyle(
                        fontSize: 12,
                        color: _healthOk! ? HydroTheme.emerald : HydroTheme.rose,
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),

          // Sensor Calibration
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'Probe Calibration',
                    style: TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: _numField(_phOffsetCtrl, 'pH Offset'),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: _numField(_tdsFactorCtrl, 'TDS Multiplier'),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),

          // Alert Thresholds
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'Alert Thresholds',
                    style: TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
                  ),
                  const SizedBox(height: 12),
                  _rangeRow('pH Min', _phMinCtrl, 'pH Max', _phMaxCtrl),
                  const SizedBox(height: 10),
                  _rangeRow('TDS Min (ppm)', _tdsMinCtrl, 'TDS Max (ppm)', _tdsMaxCtrl),
                  const SizedBox(height: 10),
                  _rangeRow('Water Temp Min (°C)', _tempMinCtrl, 'Temp Max (°C)', _tempMaxCtrl),
                  const SizedBox(height: 10),
                  _rangeRow('Humidity Min (%)', _humMinCtrl, 'Humidity Max (%)', _humMaxCtrl),
                  const SizedBox(height: 10),
                  _numField(_waterMinCtrl, 'Minimum Water Level (%)'),
                  const SizedBox(height: 16),
                  SizedBox(
                    width: double.infinity,
                    child: FilledButton.icon(
                      onPressed: _saving ? null : _saveCalibrationAndThresholds,
                      icon: const Icon(Icons.save_rounded),
                      label: Text(_saving ? 'Saving...' : 'Save Calibration & Thresholds'),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _numField(TextEditingController ctrl, String label) {
    return TextField(
      controller: ctrl,
      keyboardType: const TextInputType.numberWithOptions(
        decimal: true,
        signed: true,
      ),
      decoration: InputDecoration(labelText: label),
    );
  }

  Widget _rangeRow(
    String labelA,
    TextEditingController ctrlA,
    String labelB,
    TextEditingController ctrlB,
  ) {
    return Row(
      children: [
        Expanded(child: _numField(ctrlA, labelA)),
        const SizedBox(width: 10),
        Expanded(child: _numField(ctrlB, labelB)),
      ],
    );
  }

  Future<void> _testConnection() async {
    final normalized = AppConfig.normalizeBaseUrl(_urlCtrl.text);
    setState(() {
      _testingHealth = true;
      _healthOk = null;
    });
    final ok = await context.read<HydroFlowProvider>().testHealth(normalized);
    if (mounted) {
      setState(() {
        _testingHealth = false;
        _healthOk = ok;
      });
    }
  }

  Future<void> _applyAzureUrl() async {
    final normalized = AppConfig.normalizeBaseUrl(_urlCtrl.text);
    if (!AppConfig.isHttpsUrl(normalized)) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          backgroundColor: HydroTheme.rose,
          content: Text('Please enter a valid HTTPS Azure URL.'),
        ),
      );
      return;
    }
    _urlCtrl.text = normalized;
    await context.read<HydroFlowProvider>().setAzureBaseUrl(normalized);
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Connected to $normalized')),
      );
    }
  }

  Future<void> _saveCalibrationAndThresholds() async {
    setState(() => _saving = true);
    try {
      final provider = context.read<HydroFlowProvider>();
      final cur = provider.settings;
      final next = SystemSettings(
        calibrationPhOffset:
            double.tryParse(_phOffsetCtrl.text) ?? cur.calibrationPhOffset,
        calibrationTdsFactor:
            double.tryParse(_tdsFactorCtrl.text) ?? cur.calibrationTdsFactor,
        phMin: double.tryParse(_phMinCtrl.text) ?? cur.phMin,
        phMax: double.tryParse(_phMaxCtrl.text) ?? cur.phMax,
        tdsMin: double.tryParse(_tdsMinCtrl.text) ?? cur.tdsMin,
        tdsMax: double.tryParse(_tdsMaxCtrl.text) ?? cur.tdsMax,
        tempMin: double.tryParse(_tempMinCtrl.text) ?? cur.tempMin,
        tempMax: double.tryParse(_tempMaxCtrl.text) ?? cur.tempMax,
        waterLevelMin: double.tryParse(_waterMinCtrl.text) ?? cur.waterLevelMin,
        humidityMin: double.tryParse(_humMinCtrl.text) ?? cur.humidityMin,
        humidityMax: double.tryParse(_humMaxCtrl.text) ?? cur.humidityMax,
      );
      await provider.saveSettings(next);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Settings synced to Azure backend.')),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: HydroTheme.rose,
            content: Text('Failed to save settings: $e'),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }
}
