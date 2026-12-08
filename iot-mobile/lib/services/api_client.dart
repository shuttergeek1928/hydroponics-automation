import 'dart:convert';
import 'package:http/http.dart' as http;
import '../core/config.dart';
import '../models/models.dart';

class ApiException implements Exception {
  final int? statusCode;
  final String message;

  const ApiException(this.message, {this.statusCode});

  @override
  String toString() =>
      statusCode != null ? 'HTTP $statusCode: $message' : message;
}

class HydroApiClient {
  String _baseUrl;
  final http.Client _http;

  HydroApiClient({String? baseUrl, http.Client? client})
      : _baseUrl = AppConfig.normalizeBaseUrl(baseUrl ?? AppConfig.envBaseUrl),
        _http = client ?? http.Client();

  String get baseUrl => _baseUrl;

  set baseUrl(String value) {
    _baseUrl = AppConfig.normalizeBaseUrl(value);
  }

  Uri _uri(String path) => Uri.parse('$_baseUrl$path');

  Future<dynamic> _request(
    String method,
    String path, {
    Object? body,
    Duration timeout = const Duration(seconds: 15),
  }) async {
    final uri = _uri(path);
    final headers = <String, String>{
      'Accept': 'application/json',
      if (body != null) 'Content-Type': 'application/json',
    };

    late http.Response res;
    try {
      switch (method) {
        case 'GET':
          res = await _http.get(uri, headers: headers).timeout(timeout);
        case 'POST':
          res = await _http
              .post(uri,
                  headers: headers,
                  body: body != null ? jsonEncode(body) : null)
              .timeout(timeout);
        case 'PUT':
          res = await _http
              .put(uri,
                  headers: headers,
                  body: body != null ? jsonEncode(body) : null)
              .timeout(timeout);
        case 'DELETE':
          res = await _http.delete(uri, headers: headers).timeout(timeout);
        default:
          throw ApiException('Unsupported HTTP method: $method');
      }
    } catch (e) {
      if (e is ApiException) rethrow;
      throw ApiException('Network error: $e');
    }

    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw ApiException(
        res.body.isNotEmpty ? res.body : (res.reasonPhrase ?? 'Request failed'),
        statusCode: res.statusCode,
      );
    }

    if (res.statusCode == 204 || res.body.trim().isEmpty) {
      return null;
    }
    return jsonDecode(res.body);
  }

  Future<Map<String, dynamic>> checkHealth() async {
    final data = await _request('GET', '/health', timeout: const Duration(seconds: 8));
    if (data is Map<String, dynamic>) return data;
    return {'status': 'healthy'};
  }

  // Devices & Telemetry
  Future<List<Device>> getDevices() async {
    final data = await _request('GET', '/api/devices');
    if (data is! List) return [];
    return data
        .whereType<Map<String, dynamic>>()
        .map(Device.fromJson)
        .toList();
  }

  Future<Device?> getDeviceById(String deviceId) async {
    try {
      final data = await _request(
        'GET',
        '/api/devices/${Uri.encodeComponent(deviceId)}',
      );
      return data is Map<String, dynamic> ? Device.fromJson(data) : null;
    } on ApiException catch (e) {
      if (e.statusCode == 404) return null;
      rethrow;
    }
  }

  Future<Device> updateDevice(
    String deviceId, {
    required String name,
    required String system,
  }) async {
    final data = await _request(
      'PUT',
      '/api/devices/${Uri.encodeComponent(deviceId)}',
      body: {'name': name, 'system': system},
    );
    return Device.fromJson(data as Map<String, dynamic>);
  }

  Future<void> deleteDevice(String deviceId) async {
    await _request('DELETE', '/api/devices/${Uri.encodeComponent(deviceId)}');
  }

  Future<List<SensorReading>> getSensorHistory(
    String deviceId, {
    int hours = 24,
  }) async {
    final data = await _request(
      'GET',
      '/api/devices/${Uri.encodeComponent(deviceId)}/telemetry?hours=$hours',
    );
    if (data is! List) return [];
    return data
        .whereType<Map<String, dynamic>>()
        .map(SensorReading.fromJson)
        .toList();
  }

  // Commands
  Future<DeviceCommand> queueCommand(
    String deviceId, {
    required String commandType,
    required String commandValue,
  }) async {
    final data = await _request(
      'POST',
      '/api/devices/${Uri.encodeComponent(deviceId)}/commands',
      body: {
        'commandType': commandType,
        'commandValue': commandValue,
      },
    );
    return DeviceCommand.fromJson(data as Map<String, dynamic>);
  }

  Future<List<DeviceCommand>> getCommandsQueue() async {
    final data = await _request('GET', '/api/commands/queue');
    if (data is! List) return [];
    return data
        .whereType<Map<String, dynamic>>()
        .map(DeviceCommand.fromJson)
        .toList();
  }

  Future<void> clearCommandsQueue() async {
    await _request('DELETE', '/api/commands/queue');
  }

  // Alerts
  Future<List<AlertLog>> getAlerts() async {
    final data = await _request('GET', '/api/alerts');
    if (data is! List) return [];
    return data
        .whereType<Map<String, dynamic>>()
        .map(AlertLog.fromJson)
        .toList();
  }

  Future<void> resolveAlert(String alertId) async {
    await _request(
      'POST',
      '/api/alerts/${Uri.encodeComponent(alertId)}/resolve',
    );
  }

  Future<void> clearResolvedAlerts() async {
    await _request('DELETE', '/api/alerts/resolved');
  }

  // Schedules
  Future<List<AutomationSchedule>> getSchedules() async {
    final data = await _request('GET', '/api/schedules');
    if (data is! List) return [];
    return data
        .whereType<Map<String, dynamic>>()
        .map(AutomationSchedule.fromJson)
        .toList();
  }

  Future<AutomationSchedule> addSchedule(AutomationSchedule schedule) async {
    final data = await _request(
      'POST',
      '/api/schedules',
      body: schedule.toJson(includeId: false),
    );
    return AutomationSchedule.fromJson(data as Map<String, dynamic>);
  }

  Future<AutomationSchedule> updateSchedule(AutomationSchedule schedule) async {
    final data = await _request(
      'PUT',
      '/api/schedules/${Uri.encodeComponent(schedule.id)}',
      body: schedule.toJson(includeId: true),
    );
    return AutomationSchedule.fromJson(data as Map<String, dynamic>);
  }

  Future<void> deleteSchedule(String id) async {
    await _request('DELETE', '/api/schedules/${Uri.encodeComponent(id)}');
  }

  // Settings
  Future<SystemSettings> getSettings() async {
    final data = await _request('GET', '/api/settings');
    if (data is Map<String, dynamic>) {
      return SystemSettings.fromJson(data);
    }
    return const SystemSettings();
  }

  Future<SystemSettings> updateSettings(SystemSettings settings) async {
    final data = await _request(
      'PUT',
      '/api/settings',
      body: settings.toJson(),
    );
    if (data is Map<String, dynamic>) {
      return SystemSettings.fromJson(data);
    }
    return settings;
  }

  // Growth Observations
  Future<List<GrowthObservation>> getGrowthObservations() async {
    final data = await _request('GET', '/api/growth');
    if (data is! List) return [];
    return data
        .whereType<Map<String, dynamic>>()
        .map(GrowthObservation.fromJson)
        .toList();
  }

  Future<GrowthObservation> addGrowthObservation({
    required String date,
    required String plantName,
    required String stage,
    double? heightCm,
    required String health,
    required String notes,
  }) async {
    final data = await _request(
      'POST',
      '/api/growth',
      body: {
        'date': date,
        'plantName': plantName,
        'stage': stage,
        'heightCm': ?heightCm,
        'health': health,
        'notes': notes,
      },
    );
    return GrowthObservation.fromJson(data as Map<String, dynamic>);
  }

  Future<void> deleteGrowthObservation(String id) async {
    await _request('DELETE', '/api/growth/${Uri.encodeComponent(id)}');
  }

  // Virtual Hardware Simulator
  Future<List<SimulatedNodeState>> getSimulatorNodes() async {
    final data = await _request('GET', '/api/simulator/nodes');
    if (data is! List) return [];
    return data
        .whereType<Map<String, dynamic>>()
        .map(SimulatedNodeState.fromJson)
        .toList();
  }

  Future<SimulatedNodeState> startSimulatorNode(String deviceId) async {
    final data = await _request(
      'POST',
      '/api/simulator/nodes/${Uri.encodeComponent(deviceId)}/start',
    );
    return SimulatedNodeState.fromJson(data as Map<String, dynamic>);
  }

  Future<SimulatedNodeState> stopSimulatorNode(String deviceId) async {
    final data = await _request(
      'POST',
      '/api/simulator/nodes/${Uri.encodeComponent(deviceId)}/stop',
    );
    return SimulatedNodeState.fromJson(data as Map<String, dynamic>);
  }

  Future<SimulatedNodeState> triggerSimulatorSample(String deviceId) async {
    final data = await _request(
      'POST',
      '/api/simulator/nodes/${Uri.encodeComponent(deviceId)}/sample',
    );
    return SimulatedNodeState.fromJson(data as Map<String, dynamic>);
  }

  Future<SimulatedNodeState> updateSimulatorPins(
    String deviceId,
    Map<String, dynamic> patch,
  ) async {
    final data = await _request(
      'PUT',
      '/api/simulator/nodes/${Uri.encodeComponent(deviceId)}/pins',
      body: patch,
    );
    return SimulatedNodeState.fromJson(data as Map<String, dynamic>);
  }

  Future<SimulatedNodeState> applySimulatorPreset(
    String deviceId,
    String preset,
  ) async {
    final data = await _request(
      'POST',
      '/api/simulator/nodes/${Uri.encodeComponent(deviceId)}/preset',
      body: {'preset': preset},
    );
    return SimulatedNodeState.fromJson(data as Map<String, dynamic>);
  }

  Future<List<SimulatorSerialLog>> getSimulatorLogs([String? deviceId]) async {
    final query = deviceId != null ? '?deviceId=${Uri.encodeComponent(deviceId)}' : '';
    final data = await _request('GET', '/api/simulator/logs$query');
    if (data is! List) return [];
    return data
        .whereType<Map<String, dynamic>>()
        .map(SimulatorSerialLog.fromJson)
        .toList();
  }

  Future<void> clearSimulatorLogs([String? deviceId]) async {
    final query = deviceId != null ? '?deviceId=${Uri.encodeComponent(deviceId)}' : '';
    await _request('DELETE', '/api/simulator/logs$query');
  }

  void dispose() {
    _http.close();
  }
}
