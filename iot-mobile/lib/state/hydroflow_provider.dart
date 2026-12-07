import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../core/config.dart';
import '../models/models.dart';
import '../services/api_client.dart';
import '../services/signalr_service.dart';

class HydroFlowProvider extends ChangeNotifier {
  static const int _maxReadingsPerDevice = 120;
  static const int _maxSerialLogs = 200;

  final HydroApiClient _api = HydroApiClient();
  late final SignalRService _signalR;

  String _baseUrl = AppConfig.envBaseUrl;
  RealtimeStatus _connectionStatus = RealtimeStatus.connecting;
  bool _loading = true;
  String? _errorMessage;
  DateTime? _lastEventAt;
  Timer? _fallbackPollTimer;

  List<Device> _devices = [];
  List<AlertLog> _alerts = [];
  List<AutomationSchedule> _schedules = [];
  SystemSettings _settings = const SystemSettings();
  List<DeviceCommand> _commandsQueue = [];
  List<GrowthObservation> _growthObservations = [];
  List<SimulatedNodeState> _simulatorNodes = [];
  List<SimulatorSerialLog> _serialLogs = [];

  final StreamController<AlertLog> _criticalAlertController =
      StreamController<AlertLog>.broadcast();

  HydroFlowProvider() {
    _signalR = SignalRService(
      onStatusChanged: _handleConnectionStatus,
      onEvent: _handleSignalREvent,
    );
  }

  // Getters
  String get baseUrl => _baseUrl;
  RealtimeStatus get connectionStatus => _connectionStatus;
  bool get loading => _loading;
  String? get errorMessage => _errorMessage;
  DateTime? get lastEventAt => _lastEventAt;
  List<Device> get devices => _devices;
  List<AlertLog> get alerts => _alerts;
  List<AlertLog> get activeAlerts =>
      _alerts.where((a) => !a.resolved).toList();
  List<AutomationSchedule> get schedules => _schedules;
  SystemSettings get settings => _settings;
  List<DeviceCommand> get commandsQueue => _commandsQueue;
  List<GrowthObservation> get growthObservations => _growthObservations;
  List<SimulatedNodeState> get simulatorNodes => _simulatorNodes;
  List<SimulatorSerialLog> get serialLogs => _serialLogs;
  Stream<AlertLog> get criticalAlertsStream => _criticalAlertController.stream;

  int get onlineCount => _devices.where((d) => d.isOnline).length;
  int get activeAlertCount => activeAlerts.length;

  Future<void> initialize() async {
    final prefs = await SharedPreferences.getInstance();
    final savedUrl = prefs.getString(AppConfig.prefBaseUrlKey);
    if (savedUrl != null && savedUrl.trim().isNotEmpty) {
      _baseUrl = AppConfig.normalizeBaseUrl(savedUrl);
    } else {
      _baseUrl = AppConfig.normalizeBaseUrl(AppConfig.envBaseUrl);
    }
    _api.baseUrl = _baseUrl;
    notifyListeners();

    await refreshAll();
    unawaited(_signalR.connect(_baseUrl));
  }

  Future<void> setAzureBaseUrl(String rawUrl) async {
    final normalized = AppConfig.normalizeBaseUrl(rawUrl);
    _baseUrl = normalized;
    _api.baseUrl = normalized;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(AppConfig.prefBaseUrlKey, normalized);
    notifyListeners();

    await refreshAll();
    unawaited(_signalR.connect(_baseUrl));
  }

  Future<bool> testHealth([String? candidateUrl]) async {
    final client = candidateUrl != null
        ? HydroApiClient(baseUrl: candidateUrl)
        : _api;
    try {
      await client.checkHealth();
      return true;
    } catch (_) {
      return false;
    } finally {
      if (candidateUrl != null) {
        client.dispose();
      }
    }
  }

  Future<void> refreshAll() async {
    _loading = _devices.isEmpty;
    _errorMessage = null;
    notifyListeners();

    try {
      final results = await Future.wait<dynamic>([
        _api.getDevices().catchError((_) => _devices),
        _api.getAlerts().catchError((_) => _alerts),
        _api.getSchedules().catchError((_) => _schedules),
        _api.getSettings().catchError((_) => _settings),
        _api.getCommandsQueue().catchError((_) => _commandsQueue),
        _api.getGrowthObservations().catchError((_) => _growthObservations),
        _api.getSimulatorNodes().catchError((_) => _simulatorNodes),
        _api.getSimulatorLogs().catchError((_) => _serialLogs),
      ]);

      _devices = results[0] as List<Device>;
      _alerts = results[1] as List<AlertLog>;
      _schedules = results[2] as List<AutomationSchedule>;
      _settings = results[3] as SystemSettings;
      _commandsQueue = results[4] as List<DeviceCommand>;
      _growthObservations = results[5] as List<GrowthObservation>;
      _simulatorNodes = results[6] as List<SimulatedNodeState>;
      _serialLogs = results[7] as List<SimulatorSerialLog>;
      _lastEventAt = DateTime.now().toUtc();
    } catch (e) {
      _errorMessage = e.toString();
    } finally {
      _loading = false;
      notifyListeners();
    }
  }

  Future<List<SensorReading>> fetchDeviceHistory(
    String deviceId, {
    int hours = 24,
  }) async {
    return _api.getSensorHistory(deviceId, hours: hours);
  }

  // Actuator Commands
  Future<DeviceCommand> sendCommand(
    String deviceId, {
    required String commandType,
    required String commandValue,
  }) async {
    final cmd = await _api.queueCommand(
      deviceId,
      commandType: commandType,
      commandValue: commandValue,
    );
    _upsertCommand(cmd);
    notifyListeners();
    return cmd;
  }

  Future<void> clearCommandsQueue() async {
    await _api.clearCommandsQueue();
    _commandsQueue = [];
    notifyListeners();
  }

  // Device Management
  Future<void> renameDevice(
    String deviceId, {
    required String name,
    required String system,
  }) async {
    final updated = await _api.updateDevice(deviceId, name: name, system: system);
    _upsertDevice(updated);
    notifyListeners();
  }

  Future<void> deleteDevice(String deviceId) async {
    await _api.deleteDevice(deviceId);
    _devices = _devices.where((d) => d.deviceId != deviceId).toList();
    notifyListeners();
  }

  // Alerts
  Future<void> resolveAlert(String alertId) async {
    await _api.resolveAlert(alertId);
    _alerts = _alerts
        .map((a) => a.id == alertId
            ? a.copyWith(resolved: true, resolvedAt: DateTime.now().toUtc())
            : a)
        .toList();
    notifyListeners();
  }

  Future<void> clearResolvedAlerts() async {
    await _api.clearResolvedAlerts();
    _alerts = _alerts.where((a) => !a.resolved).toList();
    notifyListeners();
  }

  // Schedules
  Future<void> toggleSchedule(AutomationSchedule schedule, bool active) async {
    final updatedLocal = schedule.copyWith(active: active);
    _schedules = _schedules
        .map((s) => s.id == schedule.id ? updatedLocal : s)
        .toList();
    notifyListeners();
    await _api.updateSchedule(updatedLocal);
  }

  Future<void> createSchedule(AutomationSchedule schedule) async {
    final created = await _api.addSchedule(schedule);
    _schedules = [..._schedules, created];
    notifyListeners();
  }

  Future<void> deleteSchedule(String id) async {
    await _api.deleteSchedule(id);
    _schedules = _schedules.where((s) => s.id != id).toList();
    notifyListeners();
  }

  // Settings
  Future<void> saveSettings(SystemSettings next) async {
    final saved = await _api.updateSettings(next);
    _settings = saved;
    notifyListeners();
  }

  // Growth Observations
  Future<void> addGrowthObservation({
    required String date,
    required String plantName,
    required String stage,
    double? heightCm,
    required String health,
    required String notes,
  }) async {
    final created = await _api.addGrowthObservation(
      date: date,
      plantName: plantName,
      stage: stage,
      heightCm: heightCm,
      health: health,
      notes: notes,
    );
    _growthObservations = [created, ..._growthObservations];
    notifyListeners();
  }

  Future<void> deleteGrowthObservation(String id) async {
    await _api.deleteGrowthObservation(id);
    _growthObservations = _growthObservations.where((g) => g.id != id).toList();
    notifyListeners();
  }

  // Simulator Controls
  Future<void> startSimulator(String deviceId) async {
    final node = await _api.startSimulatorNode(deviceId);
    _upsertSimulatorNode(node);
    notifyListeners();
  }

  Future<void> stopSimulator(String deviceId) async {
    final node = await _api.stopSimulatorNode(deviceId);
    _upsertSimulatorNode(node);
    notifyListeners();
  }

  Future<void> triggerSimulatorSample(String deviceId) async {
    final node = await _api.triggerSimulatorSample(deviceId);
    _upsertSimulatorNode(node);
    notifyListeners();
  }

  Future<void> applySimulatorPreset(String deviceId, String preset) async {
    final node = await _api.applySimulatorPreset(deviceId, preset);
    _upsertSimulatorNode(node);
    notifyListeners();
  }

  Future<void> patchSimulatorPins(
    String deviceId,
    Map<String, dynamic> patch,
  ) async {
    final node = await _api.updateSimulatorPins(deviceId, patch);
    _upsertSimulatorNode(node);
    notifyListeners();
  }

  Future<void> clearSimulatorLogs([String? deviceId]) async {
    await _api.clearSimulatorLogs(deviceId);
    _serialLogs = deviceId != null
        ? _serialLogs.where((l) => l.deviceId != deviceId).toList()
        : [];
    notifyListeners();
  }

  // SignalR Lifecycle
  void _handleConnectionStatus(RealtimeStatus status) {
    _connectionStatus = status;
    if (status == RealtimeStatus.connected) {
      _fallbackPollTimer?.cancel();
      _fallbackPollTimer = null;
      unawaited(refreshAll());
    } else if (status == RealtimeStatus.disconnected) {
      _fallbackPollTimer ??= Timer.periodic(
        const Duration(seconds: 12),
        (_) => unawaited(refreshAll()),
      );
    }
    notifyListeners();
  }

  void _handleSignalREvent(String target, List<dynamic> args) {
    if (args.isEmpty) return;
    _lastEventAt = DateTime.now().toUtc();
    final payload = args.first;

    switch (target) {
      case 'TelemetryReceived':
        if (payload is Map<String, dynamic>) {
          final readingMap = payload['reading'] is Map<String, dynamic>
              ? payload['reading'] as Map<String, dynamic>
              : payload;
          final reading = SensorReading.fromJson(readingMap);
          if (reading.deviceId.isEmpty) return;
          final exists = _devices.any((d) => d.deviceId == reading.deviceId);
          if (!exists) {
            unawaited(refreshAll());
            return;
          }
          _devices = _devices.map((d) {
            if (d.deviceId != reading.deviceId) return d;
            final filtered =
                d.sensorReadings.where((r) => r.id != reading.id).toList();
            final merged = [reading, ...filtered]
                .take(_maxReadingsPerDevice)
                .toList();
            return d.copyWith(
              isOnline: true,
              lastSeen: reading.timestamp,
              activeSensors: reading.activeSensors ?? d.activeSensors,
              sensorReadings: merged,
            );
          }).toList();
          notifyListeners();
        }
      case 'DeviceUpdated':
        if (payload is Map<String, dynamic>) {
          _upsertDevice(Device.fromJson(payload));
          notifyListeners();
        }
      case 'DeviceDeleted':
        final deletedId = payload is Map<String, dynamic>
            ? payload['deviceId']?.toString()
            : payload?.toString();
        if (deletedId != null && deletedId.isNotEmpty) {
          _devices = _devices.where((d) => d.deviceId != deletedId).toList();
          _simulatorNodes =
              _simulatorNodes.where((n) => n.deviceId != deletedId).toList();
          notifyListeners();
        }
      case 'CommandUpdated':
        if (payload is Map<String, dynamic>) {
          _upsertCommand(DeviceCommand.fromJson(payload));
          notifyListeners();
        }
      case 'AlertCreated':
        if (payload is Map<String, dynamic>) {
          final alert = AlertLog.fromJson(payload);
          _alerts = [alert, ..._alerts.where((a) => a.id != alert.id)];
          if (!alert.resolved &&
              (alert.severity == 'critical' || alert.severity == 'warning')) {
            _criticalAlertController.add(alert);
          }
          notifyListeners();
        }
      case 'AlertUpdated':
        if (payload is Map<String, dynamic>) {
          final alert = AlertLog.fromJson(payload);
          final exists = _alerts.any((a) => a.id == alert.id);
          _alerts = exists
              ? _alerts.map((a) => a.id == alert.id ? alert : a).toList()
              : [alert, ..._alerts];
          notifyListeners();
        }
      case 'AlertsCleared':
        if (payload is List) {
          _alerts = payload
              .whereType<Map<String, dynamic>>()
              .map(AlertLog.fromJson)
              .toList();
        } else {
          _alerts = _alerts.where((a) => !a.resolved).toList();
        }
        notifyListeners();
      case 'SettingsUpdated':
        if (payload is Map<String, dynamic>) {
          _settings = SystemSettings.fromJson(payload);
          notifyListeners();
        }
      case 'SchedulesUpdated':
        if (payload is List) {
          _schedules = payload
              .whereType<Map<String, dynamic>>()
              .map(AutomationSchedule.fromJson)
              .toList();
          notifyListeners();
        } else {
          unawaited(_api.getSchedules().then((list) {
            _schedules = list;
            notifyListeners();
          }).catchError((_) {}));
        }
      case 'SimulatorNodeUpdated':
        if (payload is Map<String, dynamic>) {
          _upsertSimulatorNode(SimulatedNodeState.fromJson(payload));
          notifyListeners();
        }
      case 'SimulatorSerialLog':
        if (payload is Map<String, dynamic>) {
          final log = SimulatorSerialLog.fromJson(payload);
          final deduped = _serialLogs.where((l) => l.id != log.id).toList();
          _serialLogs = [log, ...deduped].take(_maxSerialLogs).toList();
          notifyListeners();
        }
    }
  }

  void _upsertDevice(Device incoming) {
    final idx = _devices.indexWhere((d) => d.deviceId == incoming.deviceId);
    if (idx < 0) {
      _devices = [incoming, ..._devices];
      return;
    }
    final existing = _devices[idx];
    final merged = incoming.copyWith(
      sensorReadings: incoming.sensorReadings.isNotEmpty
          ? incoming.sensorReadings
          : existing.sensorReadings,
      commands: incoming.commands.isNotEmpty
          ? incoming.commands
          : existing.commands,
    );
    _devices = [
      ..._devices.sublist(0, idx),
      merged,
      ..._devices.sublist(idx + 1),
    ];
  }

  void _upsertCommand(DeviceCommand cmd) {
    final idx = _commandsQueue.indexWhere((c) => c.id == cmd.id);
    if (idx >= 0) {
      _commandsQueue = [
        ..._commandsQueue.sublist(0, idx),
        cmd,
        ..._commandsQueue.sublist(idx + 1),
      ];
    } else {
      _commandsQueue = [cmd, ..._commandsQueue].take(100).toList();
    }

    _devices = _devices.map((d) {
      if (d.deviceId != cmd.deviceId && cmd.deviceId != 'all') return d;
      final existing = d.commands;
      final cIdx = existing.indexWhere((c) => c.id == cmd.id);
      final next = cIdx >= 0
          ? [
              ...existing.sublist(0, cIdx),
              cmd,
              ...existing.sublist(cIdx + 1),
            ]
          : [cmd, ...existing].take(50).toList();
      return d.copyWith(commands: next);
    }).toList();
  }

  void _upsertSimulatorNode(SimulatedNodeState node) {
    final idx = _simulatorNodes.indexWhere((n) => n.deviceId == node.deviceId);
    if (idx >= 0) {
      _simulatorNodes = [
        ..._simulatorNodes.sublist(0, idx),
        node,
        ..._simulatorNodes.sublist(idx + 1),
      ];
    } else {
      _simulatorNodes = [..._simulatorNodes, node];
    }
  }

  @override
  void dispose() {
    _fallbackPollTimer?.cancel();
    _criticalAlertController.close();
    _signalR.dispose();
    _api.dispose();
    super.dispose();
  }
}
