import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/theme.dart';
import '../state/hydroflow_provider.dart';
import 'analytics_screen.dart';
import 'growth_screen.dart';
import 'recipes_screen.dart';
import 'schedules_screen.dart';
import 'settings_screen.dart';
import 'simulator_screen.dart';

class MoreScreen extends StatelessWidget {
  const MoreScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final provider = context.watch<HydroFlowProvider>();

    return Scaffold(
      appBar: AppBar(title: const Text('Automation & Tools')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          _MenuTile(
            icon: Icons.schedule_rounded,
            color: HydroTheme.violet,
            title: 'Automation Schedules',
            subtitle:
                '${provider.schedules.where((s) => s.active).length} active rules',
            onTap: () => Navigator.push(
              context,
              MaterialPageRoute(builder: (_) => const SchedulesScreen()),
            ),
          ),
          _MenuTile(
            icon: Icons.show_chart_rounded,
            color: HydroTheme.teal,
            title: 'Telemetry Analytics',
            subtitle: 'Historical pH, TDS, Temp & Water Level charts',
            onTap: () => Navigator.push(
              context,
              MaterialPageRoute(builder: (_) => const AnalyticsScreen()),
            ),
          ),
          _MenuTile(
            icon: Icons.spa_rounded,
            color: HydroTheme.emerald,
            title: 'Crop Recipes & VPD Calculator',
            subtitle: 'Phenology targets & live leaf-to-air VPD engine',
            onTap: () => Navigator.push(
              context,
              MaterialPageRoute(builder: (_) => const RecipesScreen()),
            ),
          ),
          _MenuTile(
            icon: Icons.menu_book_rounded,
            color: HydroTheme.amber,
            title: 'Growth Observations',
            subtitle: '${provider.growthObservations.length} logged entries',
            onTap: () => Navigator.push(
              context,
              MaterialPageRoute(builder: (_) => const GrowthScreen()),
            ),
          ),
          _MenuTile(
            icon: Icons.developer_board_rounded,
            color: HydroTheme.teal,
            title: 'Virtual Hardware Simulator',
            subtitle: '${provider.simulatorNodes.length} simulated ESP32 node(s)',
            onTap: () => Navigator.push(
              context,
              MaterialPageRoute(builder: (_) => const SimulatorScreen()),
            ),
          ),
          _MenuTile(
            icon: Icons.settings_rounded,
            color: Colors.white70,
            title: 'Azure Connection & Calibration',
            subtitle: provider.baseUrl,
            onTap: () => Navigator.push(
              context,
              MaterialPageRoute(builder: (_) => const SettingsScreen()),
            ),
          ),
        ],
      ),
    );
  }
}

class _MenuTile extends StatelessWidget {
  final IconData icon;
  final Color color;
  final String title;
  final String subtitle;
  final VoidCallback onTap;

  const _MenuTile({
    required this.icon,
    required this.color,
    required this.title,
    required this.subtitle,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      child: ListTile(
        leading: Container(
          padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(
            color: color.withValues(alpha: 0.16),
            borderRadius: BorderRadius.circular(12),
          ),
          child: Icon(icon, color: color),
        ),
        title: Text(title, style: const TextStyle(fontWeight: FontWeight.w600)),
        subtitle: Text(
          subtitle,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(fontSize: 12, color: Colors.white60),
        ),
        trailing: const Icon(Icons.chevron_right_rounded, color: Colors.white54),
        onTap: onTap,
      ),
    );
  }
}
