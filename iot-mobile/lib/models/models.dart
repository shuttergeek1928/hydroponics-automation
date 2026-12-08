DateTime parseBackendUtc(dynamic raw) {
  if (raw == null) return DateTime.now().toUtc();
  final str = raw.toString().trim();
  if (str.isEmpty) return DateTime.now().toUtc();
  final hasZone = RegExp(r'(Z|[+-]\d{2}:?\d{2})$').hasMatch(str);
  final normalized = hasZone ? str : '${str}Z';
  return DateTime.tryParse(normalized)?.toUtc() ?? DateTime.now().toUtc();
}

double _toDouble(dynamic value, [double fallback = 0.0]) {
  if (value == null) return fallback;
  if (value is num) return value.toDouble();
  return double.tryParse(value.toString()) ?? fallback;
}

int _toInt(dynamic value, [int fallback = 0]) {
  if (value == null) return fallback;
  if (value is num) return value.toInt();
  return int.tryParse(value.toString()) ?? fallback;
}

class SystemSettings {
  final double calibrationPhOffset;
  final double calibrationTdsFactor;
  final double phMin;
  final double phMax;
  final double tdsMin;
  final double tdsMax;
  final double tempMin;
  final double tempMax;
  final double waterLevelMin;
  final double humidityMin;
  final double humidityMax;

  const SystemSettings({
    this.calibrationPhOffset = 0.0,
    this.calibrationTdsFactor = 1.0,
    this.phMin = 5.5,
    this.phMax = 6.5,
    this.tdsMin = 800,
    this.tdsMax = 1200,
    this.tempMin = 18.0,
    this.tempMax = 23.0,
    this.waterLevelMin = 70,
    this.humidityMin = 50,
    this.humidityMax = 70,
  });

  factory SystemSettings.fromJson(Map<String, dynamic> json) {
    return SystemSettings(
      calibrationPhOffset: _toDouble(json['calibrationPhOffset'], 0.0),
      calibrationTdsFactor: _toDouble(json['calibrationTdsFactor'], 1.0),
      phMin: _toDouble(json['phMin'], 5.5),
      phMax: _toDouble(json['phMax'], 6.5),
      tdsMin: _toDouble(json['tdsMin'], 800),
      tdsMax: _toDouble(json['tdsMax'], 1200),
      tempMin: _toDouble(json['tempMin'], 18.0),
      tempMax: _toDouble(json['tempMax'], 23.0),
      waterLevelMin: _toDouble(json['waterLevelMin'], 70),
      humidityMin: _toDouble(json['humidityMin'], 50),
      humidityMax: _toDouble(json['humidityMax'], 70),
    );
  }

  Map<String, dynamic> toJson() => {
        'calibrationPhOffset': calibrationPhOffset,
        'calibrationTdsFactor': calibrationTdsFactor,
        'phMin': phMin,
        'phMax': phMax,
        'tdsMin': tdsMin,
        'tdsMax': tdsMax,
        'tempMin': tempMin,
        'tempMax': tempMax,
        'waterLevelMin': waterLevelMin,
        'humidityMin': humidityMin,
        'humidityMax': humidityMax,
      };

  SystemSettings copyWith({
    double? calibrationPhOffset,
    double? calibrationTdsFactor,
    double? phMin,
    double? phMax,
    double? tdsMin,
    double? tdsMax,
    double? tempMin,
    double? tempMax,
    double? waterLevelMin,
    double? humidityMin,
    double? humidityMax,
  }) {
    return SystemSettings(
      calibrationPhOffset: calibrationPhOffset ?? this.calibrationPhOffset,
      calibrationTdsFactor: calibrationTdsFactor ?? this.calibrationTdsFactor,
      phMin: phMin ?? this.phMin,
      phMax: phMax ?? this.phMax,
      tdsMin: tdsMin ?? this.tdsMin,
      tdsMax: tdsMax ?? this.tdsMax,
      tempMin: tempMin ?? this.tempMin,
      tempMax: tempMax ?? this.tempMax,
      waterLevelMin: waterLevelMin ?? this.waterLevelMin,
      humidityMin: humidityMin ?? this.humidityMin,
      humidityMax: humidityMax ?? this.humidityMax,
    );
  }
}

class SensorReading {
  final String id;
  final String deviceId;
  final DateTime timestamp;
  final double ph;
  final double tds;
  final double temperature;
  final double waterLevel;
  final double dissolvedOxygen;
  final double ambientTemp;
  final double humidity;
  final double moisture;
  final String pumpState; // 'on' | 'off'
  final String ledState; // 'on' | 'off'
  final String? activeSensors;

  const SensorReading({
    required this.id,
    required this.deviceId,
    required this.timestamp,
    required this.ph,
    required this.tds,
    required this.temperature,
    required this.waterLevel,
    required this.dissolvedOxygen,
    required this.ambientTemp,
    required this.humidity,
    required this.moisture,
    required this.pumpState,
    required this.ledState,
    this.activeSensors,
  });

  bool get isPumpOn => pumpState == 'on';
  bool get isLedOn => ledState == 'on';

  factory SensorReading.fromJson(Map<String, dynamic> json) {
    return SensorReading(
      id: (json['id'] ?? '').toString(),
      deviceId: (json['deviceId'] ?? '').toString(),
      timestamp: parseBackendUtc(json['timestamp']),
      ph: _toDouble(json['ph']),
      tds: _toDouble(json['tds']),
      temperature: _toDouble(json['temperature']),
      waterLevel: _toDouble(json['waterLevel']),
      dissolvedOxygen: _toDouble(json['dissolvedOxygen']),
      ambientTemp: _toDouble(json['ambientTemp']),
      humidity: _toDouble(json['humidity']),
      moisture: _toDouble(json['moisture'] ?? json['sensorValue']),
      pumpState: json['pumpState'] == 'on' ? 'on' : 'off',
      ledState: json['ledState'] == 'on' ? 'on' : 'off',
      activeSensors: json['activeSensors']?.toString(),
    );
  }
}

class DeviceCommand {
  final String id;
  final String deviceId;
  final String commandType;
  final String commandValue;
  final String status; // Executed | Pending | Failed | Sent
  final DateTime createdAt;
  final DateTime? executedAt;
  final String? response;

  const DeviceCommand({
    required this.id,
    required this.deviceId,
    required this.commandType,
    required this.commandValue,
    required this.status,
    required this.createdAt,
    this.executedAt,
    this.response,
  });

  factory DeviceCommand.fromJson(Map<String, dynamic> json) {
    return DeviceCommand(
      id: (json['id'] ?? '').toString(),
      deviceId: (json['deviceId'] ?? '').toString(),
      commandType: (json['commandType'] ?? '').toString(),
      commandValue: (json['commandValue'] ?? '').toString(),
      status: (json['status'] ?? 'Pending').toString(),
      createdAt: parseBackendUtc(json['createdAt']),
      executedAt: json['executedAt'] != null ? parseBackendUtc(json['executedAt']) : null,
      response: json['response']?.toString(),
    );
  }
}

class Device {
  final int? id;
  final String deviceId;
  final String name;
  final String system;
  final bool isOnline;
  final bool isSimulated;
  final String? ipAddress;
  final String? macAddress;
  final String? firmwareVersion;
  final String? activeSensors;
  final DateTime lastSeen;
  final List<SensorReading> sensorReadings;
  final List<DeviceCommand> commands;

  const Device({
    this.id,
    required this.deviceId,
    required this.name,
    required this.system,
    required this.isOnline,
    this.isSimulated = false,
    this.ipAddress,
    this.macAddress,
    this.firmwareVersion,
    this.activeSensors,
    required this.lastSeen,
    this.sensorReadings = const [],
    this.commands = const [],
  });

  SensorReading? get latestReading =>
      sensorReadings.isNotEmpty ? sensorReadings.first : null;

  factory Device.fromJson(Map<String, dynamic> json) {
    final readingsRaw = json['sensorReadings'];
    final readings = readingsRaw is List
        ? readingsRaw
            .whereType<Map<String, dynamic>>()
            .map(SensorReading.fromJson)
            .toList()
        : <SensorReading>[];
    readings.sort((a, b) => b.timestamp.compareTo(a.timestamp));

    final cmdsRaw = json['commands'];
    final cmds = cmdsRaw is List
        ? cmdsRaw
            .whereType<Map<String, dynamic>>()
            .map(DeviceCommand.fromJson)
            .toList()
        : <DeviceCommand>[];

    final devId = (json['deviceId'] ?? '').toString();
    return Device(
      id: json['id'] is num ? (json['id'] as num).toInt() : null,
      deviceId: devId,
      name: (json['name']?.toString().isNotEmpty == true)
          ? json['name'].toString()
          : devId,
      system: (json['system']?.toString().isNotEmpty == true)
          ? json['system'].toString()
          : 'NFT',
      isOnline: json['isOnline'] == true,
      isSimulated: json['isSimulated'] == true,
      ipAddress: json['ipAddress']?.toString(),
      macAddress: json['macAddress']?.toString(),
      firmwareVersion: json['firmwareVersion']?.toString(),
      activeSensors: json['activeSensors']?.toString(),
      lastSeen: parseBackendUtc(json['lastSeen']),
      sensorReadings: readings,
      commands: cmds,
    );
  }

  Device copyWith({
    String? name,
    String? system,
    bool? isOnline,
    bool? isSimulated,
    String? activeSensors,
    DateTime? lastSeen,
    List<SensorReading>? sensorReadings,
    List<DeviceCommand>? commands,
  }) {
    return Device(
      id: id,
      deviceId: deviceId,
      name: name ?? this.name,
      system: system ?? this.system,
      isOnline: isOnline ?? this.isOnline,
      isSimulated: isSimulated ?? this.isSimulated,
      ipAddress: ipAddress,
      macAddress: macAddress,
      firmwareVersion: firmwareVersion,
      activeSensors: activeSensors ?? this.activeSensors,
      lastSeen: lastSeen ?? this.lastSeen,
      sensorReadings: sensorReadings ?? this.sensorReadings,
      commands: commands ?? this.commands,
    );
  }
}

class AlertLog {
  final String id;
  final String deviceId;
  final String deviceName;
  final String severity; // critical | warning | info
  final String message;
  final DateTime timestamp;
  final bool resolved;
  final DateTime? resolvedAt;
  final String? sensorType;
  final double? value;

  const AlertLog({
    required this.id,
    required this.deviceId,
    required this.deviceName,
    required this.severity,
    required this.message,
    required this.timestamp,
    required this.resolved,
    this.resolvedAt,
    this.sensorType,
    this.value,
  });

  factory AlertLog.fromJson(Map<String, dynamic> json) {
    return AlertLog(
      id: (json['id'] ?? '').toString(),
      deviceId: (json['deviceId'] ?? '').toString(),
      deviceName: (json['deviceName'] ?? json['deviceId'] ?? '').toString(),
      severity: (json['severity'] ?? 'info').toString(),
      message: (json['message'] ?? '').toString(),
      timestamp: parseBackendUtc(json['timestamp']),
      resolved: json['resolved'] == true,
      resolvedAt: json['resolvedAt'] != null ? parseBackendUtc(json['resolvedAt']) : null,
      sensorType: json['sensorType']?.toString(),
      value: json['value'] != null ? _toDouble(json['value']) : null,
    );
  }

  AlertLog copyWith({bool? resolved, DateTime? resolvedAt}) {
    return AlertLog(
      id: id,
      deviceId: deviceId,
      deviceName: deviceName,
      severity: severity,
      message: message,
      timestamp: timestamp,
      resolved: resolved ?? this.resolved,
      resolvedAt: resolvedAt ?? this.resolvedAt,
      sensorType: sensorType,
      value: value,
    );
  }
}

class AutomationSchedule {
  final String id;
  final String name;
  final String description;
  final String type; // watering | lighting | nutrient
  final String timeStart;
  final String? timeEnd;
  final int? duration; // minutes
  final bool active;
  final String targetDevice;

  const AutomationSchedule({
    required this.id,
    required this.name,
    required this.description,
    required this.type,
    required this.timeStart,
    this.timeEnd,
    this.duration,
    required this.active,
    required this.targetDevice,
  });

  factory AutomationSchedule.fromJson(Map<String, dynamic> json) {
    return AutomationSchedule(
      id: (json['id'] ?? '').toString(),
      name: (json['name'] ?? '').toString(),
      description: (json['description'] ?? '').toString(),
      type: (json['type'] ?? 'watering').toString(),
      timeStart: (json['timeStart'] ?? '06:00').toString(),
      timeEnd: json['timeEnd']?.toString(),
      duration: json['duration'] != null ? _toInt(json['duration']) : null,
      active: json['active'] == true,
      targetDevice: (json['targetDevice'] ?? 'all').toString(),
    );
  }

  Map<String, dynamic> toJson({bool includeId = true}) {
    final map = <String, dynamic>{
      'name': name,
      'description': description,
      'type': type,
      'timeStart': timeStart,
      'active': active,
      'targetDevice': targetDevice,
    };
    if (includeId) map['id'] = id;
    if (timeEnd != null && timeEnd!.isNotEmpty) map['timeEnd'] = timeEnd;
    if (duration != null) map['duration'] = duration;
    return map;
  }

  AutomationSchedule copyWith({bool? active}) {
    return AutomationSchedule(
      id: id,
      name: name,
      description: description,
      type: type,
      timeStart: timeStart,
      timeEnd: timeEnd,
      duration: duration,
      active: active ?? this.active,
      targetDevice: targetDevice,
    );
  }
}

class GrowthObservation {
  final String id;
  final String date; // YYYY-MM-DD
  final String plantName;
  final String stage; // Seedling | Vegetative | Flowering | Fruiting | Harvest
  final double? heightCm;
  final String health; // Excellent | Good | Fair | Poor
  final String notes;
  final DateTime createdAt;

  const GrowthObservation({
    required this.id,
    required this.date,
    required this.plantName,
    required this.stage,
    this.heightCm,
    required this.health,
    required this.notes,
    required this.createdAt,
  });

  factory GrowthObservation.fromJson(Map<String, dynamic> json) {
    return GrowthObservation(
      id: (json['id'] ?? '').toString(),
      date: (json['date'] ?? '').toString(),
      plantName: (json['plantName'] ?? '').toString(),
      stage: (json['stage'] ?? 'Vegetative').toString(),
      heightCm: json['heightCm'] != null ? _toDouble(json['heightCm']) : null,
      health: (json['health'] ?? 'Good').toString(),
      notes: (json['notes'] ?? '').toString(),
      createdAt: parseBackendUtc(json['createdAt']),
    );
  }
}

class SimulatedPinState {
  final int gpio;
  final String label;
  final String role;
  final String mode;
  final bool enabled;
  final double voltage;
  final int adcRaw;
  final bool digitalHigh;
  final double engineeringValue;
  final String unit;

  const SimulatedPinState({
    required this.gpio,
    required this.label,
    required this.role,
    required this.mode,
    required this.enabled,
    required this.voltage,
    required this.adcRaw,
    required this.digitalHigh,
    required this.engineeringValue,
    required this.unit,
  });

  factory SimulatedPinState.fromJson(Map<String, dynamic> json) {
    return SimulatedPinState(
      gpio: _toInt(json['gpio']),
      label: (json['label'] ?? '').toString(),
      role: (json['role'] ?? '').toString(),
      mode: (json['mode'] ?? '').toString(),
      enabled: json['enabled'] == true,
      voltage: _toDouble(json['voltage']),
      adcRaw: _toInt(json['adcRaw']),
      digitalHigh: json['digitalHigh'] == true,
      engineeringValue: _toDouble(json['engineeringValue']),
      unit: (json['unit'] ?? '').toString(),
    );
  }
}

class SimulatedNodeState {
  final String deviceId;
  final String name;
  final String system;
  final bool isRunning;
  final bool closedLoopPhysics;
  final int sensorIntervalMs;
  final double ph;
  final double tds;
  final double temperature;
  final double waterLevel;
  final double dissolvedOxygen;
  final double ambientTemp;
  final double humidity;
  final double moisture;
  final String ledState;
  final String pumpState;
  final int pumpRemainingSeconds;
  final int uptimeSeconds;
  final int txCount;
  final int rxCommandCount;
  final List<SimulatedPinState> pins;

  const SimulatedNodeState({
    required this.deviceId,
    required this.name,
    required this.system,
    required this.isRunning,
    required this.closedLoopPhysics,
    required this.sensorIntervalMs,
    required this.ph,
    required this.tds,
    required this.temperature,
    required this.waterLevel,
    required this.dissolvedOxygen,
    required this.ambientTemp,
    required this.humidity,
    required this.moisture,
    required this.ledState,
    required this.pumpState,
    required this.pumpRemainingSeconds,
    required this.uptimeSeconds,
    required this.txCount,
    required this.rxCommandCount,
    this.pins = const [],
  });

  factory SimulatedNodeState.fromJson(Map<String, dynamic> json) {
    final pinsRaw = json['pins'];
    final pins = pinsRaw is List
        ? pinsRaw
            .whereType<Map<String, dynamic>>()
            .map(SimulatedPinState.fromJson)
            .toList()
        : <SimulatedPinState>[];

    return SimulatedNodeState(
      deviceId: (json['deviceId'] ?? '').toString(),
      name: (json['name'] ?? '').toString(),
      system: (json['system'] ?? 'NFT').toString(),
      isRunning: json['isRunning'] == true,
      closedLoopPhysics: json['closedLoopPhysics'] == true,
      sensorIntervalMs: _toInt(json['sensorIntervalMs'], 2000),
      ph: _toDouble(json['ph'], 6.0),
      tds: _toDouble(json['tds'], 900),
      temperature: _toDouble(json['temperature'], 21.0),
      waterLevel: _toDouble(json['waterLevel'], 85),
      dissolvedOxygen: _toDouble(json['dissolvedOxygen'], 7.5),
      ambientTemp: _toDouble(json['ambientTemp'], 24.0),
      humidity: _toDouble(json['humidity'], 62),
      moisture: _toDouble(json['moisture'], 65),
      ledState: json['ledState'] == 'on' ? 'on' : 'off',
      pumpState: json['pumpState'] == 'on' ? 'on' : 'off',
      pumpRemainingSeconds: _toInt(json['pumpRemainingSeconds']),
      uptimeSeconds: _toInt(json['uptimeSeconds']),
      txCount: _toInt(json['txCount']),
      rxCommandCount: _toInt(json['rxCommandCount']),
      pins: pins,
    );
  }
}

class SimulatorSerialLog {
  final int id;
  final String deviceId;
  final DateTime timestamp;
  final String level;
  final String line;

  const SimulatorSerialLog({
    required this.id,
    required this.deviceId,
    required this.timestamp,
    required this.level,
    required this.line,
  });

  factory SimulatorSerialLog.fromJson(Map<String, dynamic> json) {
    return SimulatorSerialLog(
      id: _toInt(json['id']),
      deviceId: (json['deviceId'] ?? '').toString(),
      timestamp: parseBackendUtc(json['timestamp']),
      level: (json['level'] ?? 'INFO').toString(),
      line: (json['line'] ?? '').toString(),
    );
  }
}

class CropStageRecipe {
  final String stage;
  final double ecMin;
  final double ecMax;
  final double tdsMin;
  final double tdsMax;
  final double phMin;
  final double phMax;
  final double tempMin;
  final double tempMax;
  final double humidityMin;
  final double humidityMax;
  final double waterLevelMin;
  final double vpdMin;
  final double vpdMax;
  final String dliRange;
  final String fertigationStrategy;

  const CropStageRecipe({
    required this.stage,
    required this.ecMin,
    required this.ecMax,
    required this.tdsMin,
    required this.tdsMax,
    required this.phMin,
    required this.phMax,
    required this.tempMin,
    required this.tempMax,
    required this.humidityMin,
    required this.humidityMax,
    required this.waterLevelMin,
    required this.vpdMin,
    required this.vpdMax,
    required this.dliRange,
    required this.fertigationStrategy,
  });
}

class CropProfile {
  final String id;
  final String name;
  final String cultivarExample;
  final String category;
  final List<String> recommendedSystems;
  final String description;
  final List<CropStageRecipe> stages;

  const CropProfile({
    required this.id,
    required this.name,
    required this.cultivarExample,
    required this.category,
    required this.recommendedSystems,
    required this.description,
    required this.stages,
  });
}
