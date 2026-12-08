import 'dart:async';
import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:web_socket_channel/web_socket_channel.dart';

enum RealtimeStatus {
  connecting,
  connected,
  reconnecting,
  disconnected,
}

typedef SignalREventHandler = void Function(String target, List<dynamic> arguments);

/// Lightweight ASP.NET Core SignalR JSON Hub Protocol v1 client over WebSockets.
/// Connects cleanly to `/hubs/hydroponics` over `wss://` on Azure App Service.
class SignalRService {
  static const String _recordSeparator = '\x1e';

  final http.Client _http = http.Client();
  WebSocketChannel? _channel;
  StreamSubscription? _sub;
  Timer? _pingTimer;
  Timer? _reconnectTimer;

  String? _baseUrl;
  bool _disposed = false;
  bool _handshakeCompleted = false;
  int _reconnectAttempt = 0;

  final void Function(RealtimeStatus status) onStatusChanged;
  final SignalREventHandler onEvent;

  SignalRService({
    required this.onStatusChanged,
    required this.onEvent,
  });

  Future<void> connect(String baseUrl) async {
    _baseUrl = baseUrl;
    _disposed = false;
    _reconnectAttempt = 0;
    await _disconnectInternal(notify: false);
    await _openConnection(isReconnect: false);
  }

  Future<void> disconnect() async {
    _disposed = true;
    await _disconnectInternal(notify: true);
  }

  Future<void> _disconnectInternal({required bool notify}) async {
    _reconnectTimer?.cancel();
    _reconnectTimer = null;
    _pingTimer?.cancel();
    _pingTimer = null;
    _handshakeCompleted = false;
    await _sub?.cancel();
    _sub = null;
    try {
      await _channel?.sink.close();
    } catch (_) {}
    _channel = null;
    if (notify) {
      onStatusChanged(RealtimeStatus.disconnected);
    }
  }

  Future<void> _openConnection({required bool isReconnect}) async {
    if (_disposed || _baseUrl == null) return;

    onStatusChanged(
      isReconnect ? RealtimeStatus.reconnecting : RealtimeStatus.connecting,
    );

    try {
      // Step 1: SignalR Negotiate
      final negotiateUri =
          Uri.parse('$_baseUrl/hubs/hydroponics/negotiate?negotiateVersion=1');
      final negRes = await _http
          .post(negotiateUri)
          .timeout(const Duration(seconds: 10));

      if (negRes.statusCode < 200 || negRes.statusCode >= 300) {
        throw Exception('Negotiate failed: HTTP ${negRes.statusCode}');
      }

      final negJson = jsonDecode(negRes.body) as Map<String, dynamic>;
      final token = (negJson['connectionToken'] ?? negJson['connectionId'] ?? '')
          .toString();

      // Step 2: Upgrade to WebSocket (wss:// for https://)
      final httpUri = Uri.parse('$_baseUrl/hubs/hydroponics');
      final wsScheme = httpUri.scheme == 'https' ? 'wss' : 'ws';
      final wsUri = httpUri.replace(
        scheme: wsScheme,
        queryParameters: token.isNotEmpty ? {'id': token} : null,
      );

      final channel = WebSocketChannel.connect(wsUri);
      await channel.ready.timeout(const Duration(seconds: 10));
      if (_disposed) {
        await channel.sink.close();
        return;
      }

      _channel = channel;
      _handshakeCompleted = false;

      _sub = channel.stream.listen(
        _handleMessage,
        onError: (_) => _scheduleReconnect(),
        onDone: _scheduleReconnect,
        cancelOnError: true,
      );

      // Step 3: Send SignalR JSON Hub Protocol handshake
      channel.sink.add(
        '${jsonEncode({'protocol': 'json', 'version': 1})}$_recordSeparator',
      );
    } catch (_) {
      _scheduleReconnect();
    }
  }

  void _handleMessage(dynamic raw) {
    if (_disposed || raw is! String) return;
    final frames = raw.split(_recordSeparator);
    for (final frame in frames) {
      final trimmed = frame.trim();
      if (trimmed.isEmpty) continue;

      try {
        final decoded = jsonDecode(trimmed);
        if (decoded is! Map<String, dynamic>) continue;

        if (!_handshakeCompleted) {
          if (decoded['error'] != null) {
            _scheduleReconnect();
            return;
          }
          _handshakeCompleted = true;
          _reconnectAttempt = 0;
          onStatusChanged(RealtimeStatus.connected);
          _startPingLoop();
          continue;
        }

        final type = decoded['type'];
        if (type == 1) {
          // Server-to-client Invocation
          final target = decoded['target']?.toString();
          final args = decoded['arguments'];
          if (target != null && args is List) {
            onEvent(target, args);
          }
        } else if (type == 6) {
          // Ping from server — respond with ping
          _sendFrame({'type': 6});
        } else if (type == 7) {
          // Close message from server
          _scheduleReconnect();
        }
      } catch (_) {
        // Ignore malformed frame
      }
    }
  }

  void _startPingLoop() {
    _pingTimer?.cancel();
    _pingTimer = Timer.periodic(const Duration(seconds: 15), (_) {
      if (_handshakeCompleted && _channel != null) {
        _sendFrame({'type': 6});
      }
    });
  }

  void _sendFrame(Map<String, dynamic> payload) {
    try {
      _channel?.sink.add('${jsonEncode(payload)}$_recordSeparator');
    } catch (_) {}
  }

  void _scheduleReconnect() {
    if (_disposed) return;
    _pingTimer?.cancel();
    _pingTimer = null;
    _handshakeCompleted = false;
    _sub?.cancel();
    _sub = null;
    try {
      _channel?.sink.close();
    } catch (_) {}
    _channel = null;

    onStatusChanged(RealtimeStatus.disconnected);

    final delays = [2, 4, 8, 15, 20];
    final delaySec = delays[_reconnectAttempt.clamp(0, delays.length - 1)];
    _reconnectAttempt++;

    _reconnectTimer?.cancel();
    _reconnectTimer = Timer(Duration(seconds: delaySec), () {
      if (!_disposed) {
        _openConnection(isReconnect: true);
      }
    });
  }

  void dispose() {
    _disposed = true;
    _disconnectInternal(notify: false);
    _http.close();
  }
}
