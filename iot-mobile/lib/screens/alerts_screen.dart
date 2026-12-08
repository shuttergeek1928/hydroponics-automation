import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/theme.dart';
import '../state/hydroflow_provider.dart';
import '../widgets/shared_widgets.dart';

class AlertsScreen extends StatefulWidget {
  const AlertsScreen({super.key});

  @override
  State<AlertsScreen> createState() => _AlertsScreenState();
}

class _AlertsScreenState extends State<AlertsScreen> {
  bool _showResolved = false;

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<HydroFlowProvider>();
    final filtered = provider.alerts
        .where((a) => _showResolved ? a.resolved : !a.resolved)
        .toList();

    return Scaffold(
      appBar: AppBar(
        title: const Text('Alerts'),
        actions: [
          if (provider.alerts.any((a) => a.resolved))
            TextButton(
              onPressed: () => provider.clearResolvedAlerts(),
              child: const Text('Clear Resolved'),
            ),
        ],
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
            child: SegmentedButton<bool>(
              segments: [
                ButtonSegment(
                  value: false,
                  label: Text('Active (${provider.activeAlertCount})'),
                ),
                ButtonSegment(
                  value: true,
                  label: Text(
                    'Resolved (${provider.alerts.length - provider.activeAlertCount})',
                  ),
                ),
              ],
              selected: {_showResolved},
              onSelectionChanged: (s) =>
                  setState(() => _showResolved = s.first),
            ),
          ),
          Expanded(
            child: RefreshIndicator(
              onRefresh: provider.refreshAll,
              child: filtered.isEmpty
                  ? ListView(
                      padding: const EdgeInsets.all(32),
                      children: [
                        Center(
                          child: Column(
                            children: [
                              Icon(
                                _showResolved
                                    ? Icons.history_rounded
                                    : Icons.verified_rounded,
                                size: 44,
                                color: HydroTheme.emerald,
                              ),
                              const SizedBox(height: 10),
                              Text(
                                _showResolved
                                    ? 'No resolved alerts'
                                    : 'All systems nominal — no active alerts!',
                                style: const TextStyle(color: HydroTheme.textMuted),
                              ),
                            ],
                          ),
                        ),
                      ],
                    )
                  : ListView.builder(
                      padding: const EdgeInsets.all(16),
                      itemCount: filtered.length,
                      itemBuilder: (context, index) {
                        final alert = filtered[index];
                        final color = switch (alert.severity) {
                          'critical' => HydroTheme.rose,
                          'warning' => HydroTheme.amber,
                          _ => HydroTheme.teal,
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
                                    StatusPill(
                                      text: alert.severity.toUpperCase(),
                                      color: color,
                                    ),
                                    const SizedBox(width: 8),
                                    Expanded(
                                      child: Text(
                                        alert.deviceName,
                                        style: const TextStyle(
                                          fontWeight: FontWeight.w600,
                                          fontSize: 13,
                                        ),
                                      ),
                                    ),
                                    Text(
                                      formatRelativeTime(alert.timestamp),
                                      style: const TextStyle(
                                        fontSize: 11,
                                        color: HydroTheme.textSubtle,
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 8),
                                Text(alert.message),
                                if (!alert.resolved) ...[
                                  const SizedBox(height: 10),
                                  Align(
                                    alignment: Alignment.centerRight,
                                    child: OutlinedButton.icon(
                                      onPressed: () =>
                                          provider.resolveAlert(alert.id),
                                      icon: const Icon(Icons.check_rounded,
                                          size: 16),
                                      label: const Text('Resolve'),
                                    ),
                                  ),
                                ],
                              ],
                            ),
                          ),
                        );
                      },
                    ),
            ),
          ),
        ],
      ),
    );
  }
}
