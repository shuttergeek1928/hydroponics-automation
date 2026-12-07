import 'dart:async';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'core/theme.dart';
import 'models/models.dart';
import 'screens/alerts_screen.dart';
import 'screens/controls_screen.dart';
import 'screens/dashboard_screen.dart';
import 'screens/devices_screen.dart';
import 'screens/more_screen.dart';
import 'state/hydroflow_provider.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const HydroFlowApp());
}

class HydroFlowApp extends StatelessWidget {
  final bool autoInitialize;

  const HydroFlowApp({super.key, this.autoInitialize = true});

  @override
  Widget build(BuildContext context) {
    return ChangeNotifierProvider(
      create: (_) {
        final provider = HydroFlowProvider();
        if (autoInitialize) {
          unawaited(provider.initialize());
        }
        return provider;
      },
      child: MaterialApp(
        title: 'HydroFlow',
        debugShowCheckedModeBanner: false,
        theme: HydroTheme.darkTheme(),
        home: const HydroFlowShell(),
      ),
    );
  }
}

class HydroFlowShell extends StatefulWidget {
  const HydroFlowShell({super.key});

  @override
  State<HydroFlowShell> createState() => _HydroFlowShellState();
}

class _HydroFlowShellState extends State<HydroFlowShell> {
  int _tabIndex = 0;
  StreamSubscription<AlertLog>? _alertSub;

  static const _screens = [
    DashboardScreen(),
    ControlsScreen(),
    DevicesScreen(),
    AlertsScreen(),
    MoreScreen(),
  ];

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final provider = context.read<HydroFlowProvider>();
      _alertSub = provider.criticalAlertsStream.listen((alert) {
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: alert.severity == 'critical'
                ? HydroTheme.rose
                : HydroTheme.amber,
            duration: const Duration(seconds: 5),
            content: Text(
              '${alert.severity.toUpperCase()} (${alert.deviceName}): ${alert.message}',
            ),
            action: SnackBarAction(
              label: 'View',
              textColor: Colors.white,
              onPressed: () => setState(() => _tabIndex = 3),
            ),
          ),
        );
      });
    });
  }

  @override
  void dispose() {
    _alertSub?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final alertCount = context.select<HydroFlowProvider, int>(
      (p) => p.activeAlertCount,
    );

    return Scaffold(
      body: IndexedStack(
        index: _tabIndex,
        children: _screens,
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tabIndex,
        onDestinationSelected: (idx) => setState(() => _tabIndex = idx),
        destinations: [
          const NavigationDestination(
            icon: Icon(Icons.dashboard_outlined),
            selectedIcon: Icon(Icons.dashboard_rounded),
            label: 'Overview',
          ),
          const NavigationDestination(
            icon: Icon(Icons.tune_outlined),
            selectedIcon: Icon(Icons.tune_rounded),
            label: 'Controls',
          ),
          const NavigationDestination(
            icon: Icon(Icons.memory_outlined),
            selectedIcon: Icon(Icons.memory_rounded),
            label: 'Devices',
          ),
          NavigationDestination(
            icon: Badge(
              isLabelVisible: alertCount > 0,
              label: Text('$alertCount'),
              child: const Icon(Icons.notifications_outlined),
            ),
            selectedIcon: Badge(
              isLabelVisible: alertCount > 0,
              label: Text('$alertCount'),
              child: const Icon(Icons.notifications_rounded),
            ),
            label: 'Alerts',
          ),
          const NavigationDestination(
            icon: Icon(Icons.grid_view_outlined),
            selectedIcon: Icon(Icons.grid_view_rounded),
            label: 'More',
          ),
        ],
      ),
    );
  }
}
