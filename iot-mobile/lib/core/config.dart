/// Default Azure App Service URL can be baked in at build time via:
/// `flutter build apk --dart-define=API_BASE_URL=https://your-app.azurewebsites.net`
/// Users can also update it anytime from the in-app Settings screen.
class AppConfig {
  static const String envBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue:
        'https://hydroflow-iot-01-c5caauatftf6hmgh.australiaeast-01.azurewebsites.net',
  );

  static const String prefBaseUrlKey = 'hf_azure_base_url';

  static String normalizeBaseUrl(String raw) {
    var cleaned = raw.trim();
    if (cleaned.isEmpty) return envBaseUrl;
    if (!cleaned.startsWith('https://') && !cleaned.startsWith('http://')) {
      cleaned = 'https://$cleaned';
    }
    cleaned = cleaned.replaceAll(RegExp(r'/+$'), '');
    if (cleaned.toLowerCase().endsWith('/api')) {
      cleaned = cleaned.substring(0, cleaned.length - 4).replaceAll(RegExp(r'/+$'), '');
    }
    return cleaned.isEmpty ? envBaseUrl : cleaned;
  }

  static bool isHttpsUrl(String url) {
    final uri = Uri.tryParse(url);
    return uri != null && uri.scheme == 'https' && uri.host.isNotEmpty;
  }
}
