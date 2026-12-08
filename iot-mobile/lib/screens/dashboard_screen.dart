import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/theme.dart';
import '../models/models.dart';
import '../services/agronomy_service.dart';
import '../state/hydroflow_provider.dart';
import '../widgets/shared_widgets.dart';
import 'settings_screen.dart';

class DashboardScreen extends StatefulWidget {
  const DashboardScreen({super.key});

  @override
  State<DashboardScreen> createState() => _DashboardScreenState();
}

class _DashboardScreenState extends State<DashboardScreen> {
  String? _selectedDeviceId;

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<HydroFlowProvider>();
    final devices = provider.devices;
    final settings = provider.settings;

    Device? activeDevice;
    if (devices.isNotEmpty) {
      activeDevice = devices.firstWhere(
        (d) => d.deviceId == _selectedDeviceId,
        orElse: () => devices.first,
      );
    }

    final reading = activeDevice?.latestReading;
    final vpd = reading != null
        ? AgronomyService.calculateVpd(reading.ambientTemp, reading.humidity)
        : null;
    final doSat = reading != null
        ? AgronomyService.calculateDoSaturation(
            reading.temperature,
            reading.dissolvedOxygen,
          )
        : null;

    final issues = <String>[];
    if (reading != null) {
      if (reading.ph < settings.phMin || reading.ph > settings.phMax) {
        issues.add('pH');
      }
      if (reading.tds < settings.tdsMin || reading.tds > settings.tdsMax) {
        issues.add('Nutrients');
      }
      if (reading.temperature < settings.tempMin ||
          reading.temperature > settings.tempMax) {
        issues.add('Water temp');
      }
      if (reading.waterLevel < settings.waterLevelMin) {
        issues.add('Water level');
      }
    }

    return Scaffold(
      appBar: AppBar(
        title: const Row(
          children: [
            Icon(Icons.eco_rounded, color: HydroTheme.emerald, size: 24),
            SizedBox(width: 8),
            Text('HydroFlow', style: TextStyle(fontWeight: FontWeight.w700)),
          ],
        ),
        actions: [
          Padding(
            padding: const EdgeInsets.only(right: 8),
            child: ConnectionBadge(
              status: provider.connectionStatus,
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(builder: (_) => const SettingsScreen()),
              ),
            ),
          ),
          IconButton(
            icon: const Icon(Icons.refresh_rounded),
            tooltip: 'Refresh',
            onPressed: () => provider.refreshAll(),
          ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: provider.refreshAll,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            if (provider.errorMessage != null)
              Card(
                color: HydroTheme.rose.withValues(alpha: 0.15),
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Row(
                    children: [
                      const Icon(Icons.cloud_off, color: HydroTheme.rose),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          'Cannot reach ${provider.baseUrl}. Check your Azure URL in Settings.',
                          style: const TextStyle(fontSize: 13),
                        ),
                      ),
                      TextButton(
                        onPressed: () => Navigator.push(
                          context,
                          MaterialPageRoute(
                            builder: (_) => const SettingsScreen(),
                          ),
                        ),
                        child: const Text('Configure'),
                      ),
                    ],
                  ),
                ),
              ),
            if (devices.isNotEmpty)
              _StatusBanner(
                online: activeDevice?.isOnline ?? false,
                issues: issues,
                alerts: provider.activeAlertCount,
              ),
            const SizedBox(height: 16),

            // Device Picker
            if (devices.isNotEmpty) ...[
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text(
                    'Device',
                    style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
                  ),
                  if (activeDevice != null)
                    StatusPill(
                      text: activeDevice.isOnline ? 'ONLINE' : 'OFFLINE',
                      color: activeDevice.isOnline
                          ? HydroTheme.emerald
                          : HydroTheme.rose,
                    ),
                ],
              ),
              const SizedBox(height: 8),
              DropdownButtonFormField<String>(
                initialValue: activeDevice?.deviceId,
                decoration: const InputDecoration(
                  contentPadding:
                      EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                ),
                items: devices
                    .map(
                      (d) => DropdownMenuItem(
                        value: d.deviceId,
                        child: Text('${d.name} (${d.system})'),
                      ),
                    )
                    .toList(),
                onChanged: (val) => setState(() => _selectedDeviceId = val),
              ),
              const SizedBox(height: 16),
            ] else if (!provider.loading) ...[
              const Card(
                child: Padding(
                  padding: EdgeInsets.all(24),
                  child: Column(
                    children: [
                      Icon(Icons.sensors_off_rounded,
                          size: 40, color: HydroTheme.textSubtle),
                      SizedBox(height: 10),
                      Text(
                        'No devices connected yet',
                        style: TextStyle(fontWeight: FontWeight.w600),
                      ),
                      SizedBox(height: 4),
                      Text(
                        'Verify your Azure backend URL in Settings or start a simulator node.',
                        textAlign: TextAlign.center,
                        style: TextStyle(fontSize: 12, color: HydroTheme.textMuted),
                      ),
                    ],
                  ),
                ),
              ),
            ],

            if (reading != null && activeDevice != null) ...[
              // Quick Actuator Controls Strip
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Row(
                    children: [
                      Expanded(
                        child: _QuickActuatorButton(
                          label: 'Grow LED',
                          isOn: reading.isLedOn,
                          icon: Icons.light_mode_rounded,
                          activeColor: HydroTheme.amber,
                          onTap: () => _sendQuickCommand(
                            context,
                            provider,
                            activeDevice!.deviceId,
                            'led',
                            reading.isLedOn ? 'off' : 'on',
                          ),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: _QuickActuatorButton(
                          label: 'Nutrient Pump',
                          isOn: reading.isPumpOn,
                          icon: Icons.water_drop_rounded,
                          activeColor: HydroTheme.teal,
                          onTap: () => _sendQuickCommand(
                            context,
                            provider,
                            activeDevice!.deviceId,
                            'pump',
                            reading.isPumpOn ? 'off' : 'on',
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 12),

              // Telemetry Grid
              GridView.count(
                crossAxisCount: 2,
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                crossAxisSpacing: 10,
                mainAxisSpacing: 10,
                childAspectRatio: 1.38,
                children: [
                  MetricCard(
                    label: 'Reservoir pH',
                    value: reading.ph.toStringAsFixed(2),
                    unit: 'pH',
                    subtitle:
                        'Target ${settings.phMin.toStringAsFixed(1)}–${settings.phMax.toStringAsFixed(1)}',
                    icon: Icons.science_rounded,
                    color: HydroTheme.emerald,
                    alert: reading.ph < settings.phMin ||
                        reading.ph > settings.phMax,
                  ),
                  MetricCard(
                    label: 'Nutrient TDS / EC',
                    value: reading.tds.toStringAsFixed(0),
                    unit: 'ppm',
                    subtitle:
                        'EC ${AgronomyService.tdsToEc(reading.tds).toStringAsFixed(2)} mS/cm',
                    icon: Icons.bolt_rounded,
                    color: HydroTheme.teal,
                    alert: reading.tds < settings.tdsMin ||
                        reading.tds > settings.tdsMax,
                  ),
                  MetricCard(
                    label: 'Water Temp',
                    value: reading.temperature.toStringAsFixed(1),
                    unit: '°C',
                    subtitle:
                        'Target ${settings.tempMin.toStringAsFixed(0)}–${settings.tempMax.toStringAsFixed(0)}°C',
                    icon: Icons.thermostat_rounded,
                    color: HydroTheme.amber,
                    alert: reading.temperature < settings.tempMin ||
                        reading.temperature > settings.tempMax,
                  ),
                  MetricCard(
                    label: 'Water Level',
                    value: reading.waterLevel.toStringAsFixed(0),
                    unit: '%',
                    subtitle: 'Min ${settings.waterLevelMin.toStringAsFixed(0)}%',
                    icon: Icons.waves_rounded,
                    color: HydroTheme.teal,
                    alert: reading.waterLevel < settings.waterLevelMin,
                  ),
                  MetricCard(
                    label: 'Dissolved O₂',
                    value: reading.dissolvedOxygen.toStringAsFixed(1),
                    unit: 'mg/L',
                    subtitle: doSat != null
                        ? '${doSat.saturationPct}% sat • ${doSat.pythiumRisk} risk'
                        : null,
                    icon: Icons.air_rounded,
                    color: HydroTheme.violet,
                    alert: doSat?.pythiumRisk == 'high',
                  ),
                  MetricCard(
                    label: 'Climate (VPD)',
                    value: vpd != null ? vpd.vpdKpa.toStringAsFixed(2) : '--',
                    unit: 'kPa',
                    subtitle:
                        '${reading.ambientTemp.toStringAsFixed(1)}°C • ${reading.humidity.toStringAsFixed(0)}% RH',
                    icon: Icons.cloud_rounded,
                    color: HydroTheme.emerald,
                    alert: vpd?.status == 'danger',
                  ),
                ],
              ),
              const SizedBox(height: 12),

              // Agronomy Insight Card
              if (vpd != null)
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(14),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Icon(
                              Icons.insights_rounded,
                              size: 18,
                              color: vpd.status == 'optimal'
                                  ? HydroTheme.emerald
                                  : vpd.status == 'warning'
                                      ? HydroTheme.amber
                                      : HydroTheme.rose,
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                'VPD Zone: ${vpd.zoneLabel}',
                                style: const TextStyle(
                                  fontWeight: FontWeight.w600,
                                  fontSize: 13,
                                ),
                              ),
                            ),
                            Text(
                              formatRelativeTime(reading.timestamp),
                              style: const TextStyle(
                                fontSize: 11,
                                color: HydroTheme.textSubtle,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 6),
                        Text(
                          vpd.recommendation,
                          style: const TextStyle(
                            fontSize: 12,
                            color: HydroTheme.textMuted,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
            ],
          ],
        ),
      ),
    );
  }

  Future<void> _sendQuickCommand(
    BuildContext context,
    HydroFlowProvider provider,
    String deviceId,
    String type,
    String value,
  ) async {
    try {
      await provider.sendCommand(
        deviceId,
        commandType: type,
        commandValue: value,
      );
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Queued $type -> $value for $deviceId')),
        );
      }
    } catch (e) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: HydroTheme.rose,
            content: Text('Command failed: $e'),
          ),
        );
      }
    }
  }
}

class _StatusBanner extends StatelessWidget {
  final bool online;
  final List<String> issues;
  final int alerts;

  const _StatusBanner({
    required this.online,
    required this.issues,
    required this.alerts,
  });

  @override
  Widget build(BuildContext context) {
    final (color, icon, title, detail) = !online
        ? (
            HydroTheme.textMuted,
            Icons.cloud_off_rounded,
            'Device offline',
            'Check that your sensor is powered and on Wi-Fi.',
          )
        : issues.isNotEmpty
            ? (
                HydroTheme.amber,
                Icons.warning_amber_rounded,
                'Needs attention',
                'Out of range: ${issues.join(', ')}',
              )
            : (
                HydroTheme.primary,
                Icons.check_circle_rounded,
                'Everything looks good',
                alerts > 0
                    ? '$alerts active alert${alerts == 1 ? '' : 's'}'
                    : 'All readings are in the healthy range.',
              );

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: color.withValues(alpha: 0.4)),
      ),
      child: Row(
        children: [
          Icon(icon, color: color, size: 32),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: const TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  detail,
                  style: const TextStyle(
                    fontSize: 13,
                    color: HydroTheme.textMuted,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _QuickActuatorButton extends StatelessWidget {
  final String label;
  final bool isOn;
  final IconData icon;
  final Color activeColor;
  final VoidCallback onTap;

  const _QuickActuatorButton({
    required this.label,
    required this.isOn,
    required this.icon,
    required this.activeColor,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(12),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
        decoration: BoxDecoration(
          color: isOn
              ? activeColor.withValues(alpha: 0.2)
              : Colors.black.withValues(alpha: 0.04),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(
            color: isOn
                ? activeColor.withValues(alpha: 0.6)
                : Colors.black.withValues(alpha: 0.1),
          ),
        ),
        child: Row(
          children: [
            Icon(icon, color: isOn ? activeColor : HydroTheme.textSubtle, size: 22),
            const SizedBox(width: 8),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    label,
                    style: const TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  Text(
                    isOn ? 'ON' : 'OFF',
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w700,
                      color: isOn ? activeColor : HydroTheme.textSubtle,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
