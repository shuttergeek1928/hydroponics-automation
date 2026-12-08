import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../core/theme.dart';
import '../state/hydroflow_provider.dart';
import 'analytics_screen.dart';
import 'devices_screen.dart';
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
      appBar: AppBar(title: const Text('More')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          _MenuTile(
            icon: Icons.memory_rounded,
            color: HydroTheme.primary,
            title: 'My Devices',
            subtitle: '${provider.devices.length} connected',
            onTap: () => _open(context, const DevicesScreen()),
          ),
          _MenuTile(
            icon: Icons.schedule_rounded,
            color: HydroTheme.violet,
            title: 'Schedules',
            subtitle:
                '${provider.schedules.where((s) => s.active).length} active',
            onTap: () => _open(context, const SchedulesScreen()),
          ),
          _MenuTile(
            icon: Icons.show_chart_rounded,
            color: HydroTheme.teal,
            title: 'History & Charts',
            subtitle: 'pH, nutrients, temperature, water level',
            onTap: () => _open(context, const AnalyticsScreen()),
          ),
          _MenuTile(
            icon: Icons.settings_rounded,
            color: HydroTheme.textMuted,
            title: 'Settings',
            subtitle: provider.baseUrl,
            onTap: () => _open(context, const SettingsScreen()),
          ),
          Theme(
            data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
            child: ExpansionTile(
              tilePadding: const EdgeInsets.symmetric(horizontal: 4),
              title: const Text(
                'More tools',
                style: TextStyle(
                  fontWeight: FontWeight.w600,
                  color: HydroTheme.textMuted,
                ),
              ),
              children: [
                _MenuTile(
                  icon: Icons.spa_rounded,
                  color: HydroTheme.primary,
                  title: 'Crop Guides',
                  subtitle: 'Target values for each plant',
                  onTap: () => _open(context, const RecipesScreen()),
                ),
                _MenuTile(
                  icon: Icons.menu_book_rounded,
                  color: HydroTheme.amber,
                  title: 'Plant Journal',
                  subtitle: '${provider.growthObservations.length} notes',
                  onTap: () => _open(context, const GrowthScreen()),
                ),
                _MenuTile(
                  icon: Icons.developer_board_rounded,
                  color: HydroTheme.teal,
                  title: 'Test Simulator',
                  subtitle: 'Try the app without hardware',
                  onTap: () => _open(context, const SimulatorScreen()),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  void _open(BuildContext context, Widget screen) =>
      Navigator.push(context, MaterialPageRoute(builder: (_) => screen));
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
          style: const TextStyle(fontSize: 12, color: HydroTheme.textMuted),
        ),
        trailing: const Icon(Icons.chevron_right_rounded, color: HydroTheme.textSubtle),
        onTap: onTap,
      ),
    );
  }
}
