import 'package:flutter_test/flutter_test.dart';
import 'package:hydroflow_mobile/core/config.dart';
import 'package:hydroflow_mobile/main.dart';
import 'package:hydroflow_mobile/models/models.dart';
import 'package:hydroflow_mobile/services/agronomy_service.dart';

void main() {
  test('AppConfig normalizes Azure URLs cleanly', () {
    expect(
      AppConfig.normalizeBaseUrl('hydroflow-iot-001.azurewebsites.net/api/'),
      'https://hydroflow-iot-001.azurewebsites.net',
    );
    expect(
      AppConfig.isHttpsUrl('https://hydroflow-iot-001.azurewebsites.net'),
      isTrue,
    );
  });

  test('AgronomyService computes VPD, EC, and DO saturation accurately', () {
    final vpd = AgronomyService.calculateVpd(24.0, 65.0);
    expect(vpd.vpdKpa, greaterThan(0.5));
    expect(vpd.status, 'optimal');

    expect(AgronomyService.tdsToEc(1000), 2.0);

    final doSat = AgronomyService.calculateDoSaturation(20.0, 8.0);
    expect(doSat.pythiumRisk, 'low');
  });

  test('Device and SensorReading parse backend UTC timestamps safely', () {
    final device = Device.fromJson({
      'deviceId': 'ESP32_001',
      'name': 'NFT Zone A',
      'system': 'NFT',
      'isOnline': true,
      'lastSeen': '2026-12-07T18:00:00',
      'sensorReadings': [
        {
          'id': 1,
          'deviceId': 'ESP32_001',
          'timestamp': '2026-12-07T18:00:00',
          'ph': 6.0,
          'tds': 950,
          'temperature': 20.5,
          'waterLevel': 88,
          'dissolvedOxygen': 7.8,
          'ambientTemp': 24.0,
          'humidity': 62.0,
          'pumpState': 'on',
          'ledState': 'off',
        }
      ],
    });

    expect(device.deviceId, 'ESP32_001');
    expect(device.latestReading?.isPumpOn, isTrue);
    expect(device.latestReading?.isLedOn, isFalse);
    expect(device.lastSeen.isUtc, isTrue);
  });

  testWidgets('HydroFlowApp renders bottom navigation shell', (tester) async {
    await tester.pumpWidget(const HydroFlowApp(autoInitialize: false));
    expect(find.text('HydroFlow'), findsOneWidget);
    expect(find.text('Overview'), findsOneWidget);
    expect(find.text('Controls'), findsOneWidget);
    expect(find.text('Devices'), findsOneWidget);
    expect(find.text('Alerts'), findsOneWidget);
    expect(find.text('More'), findsOneWidget);
  });
}
