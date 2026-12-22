import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../api/api_client.dart';
import '../api/models.dart';

/// Holds the server address, the signed-in user and their token. Persists them across launches.
class Session extends ChangeNotifier {
  static const _kServer = 'linkvault.serverUrl';
  static const _kToken = 'linkvault.token';
  static const _kUser = 'linkvault.user';

  bool ready = false;
  String? serverUrl;
  User? user;
  ServerInfo? serverInfo;
  ApiClient? _api;

  bool get signedIn => _api?.token != null && user != null;

  ApiClient get api {
    final api = _api;
    if (api == null) throw StateError('Not signed in');
    return api;
  }

  static String get deviceName {
    if (kIsWeb) return 'Web browser';
    return switch (defaultTargetPlatform) {
      TargetPlatform.android => 'Android app',
      TargetPlatform.iOS => 'iPhone/iPad app',
      TargetPlatform.macOS => 'macOS app',
      TargetPlatform.windows => 'Windows app',
      TargetPlatform.linux => 'Linux app',
      _ => 'Linkvault app',
    };
  }

  /// When the web app is served by the Linkvault server itself, the API lives on the same origin.
  static String? get defaultServerUrl {
    if (!kIsWeb) return null;
    final base = Uri.base;
    return (base.scheme == 'http' || base.scheme == 'https') ? base.origin : null;
  }

  /// Accepts "links.example.com", "192.168.1.5:3000", "https://x.com/" and returns a clean base URL.
  static String normaliseServerUrl(String input) {
    var s = input.trim();
    while (s.endsWith('/')) {
      s = s.substring(0, s.length - 1);
    }
    if (!s.startsWith('http://') && !s.startsWith('https://')) {
      final host = s.split(':').first.split('/').first;
      final local = host == 'localhost' || RegExp(r'^\d+\.\d+\.\d+\.\d+$').hasMatch(host) || host.endsWith('.local');
      s = '${local ? 'http' : 'https'}://$s';
    }
    return s;
  }

  ApiClient _client(String base, String? token) =>
      ApiClient(baseUrl: base, token: token, onUnauthorized: () => signOutLocally());

  Future<void> load() async {
    final prefs = await SharedPreferences.getInstance();
    serverUrl = prefs.getString(_kServer) ?? defaultServerUrl;
    final token = prefs.getString(_kToken);
    final userJson = prefs.getString(_kUser);
    if (serverUrl != null && token != null && userJson != null) {
      try {
        user = User.fromJson(jsonDecode(userJson) as Map<String, dynamic>);
        _api = _client(serverUrl!, token);
      } catch (_) {
        user = null;
      }
    }
    ready = true;
    notifyListeners();
    if (signedIn) {
      // Refresh in the background; a 401 here signs the user out via onUnauthorized.
      try {
        user = await api.me();
        serverInfo = await api.serverInfo();
        await prefs.setString(_kUser, jsonEncode(user!.toJson()));
        notifyListeners();
      } on ApiException catch (_) {
        // Offline: keep the cached user so the app still opens.
      }
    }
  }

  /// Checks that [url] is a Linkvault server and returns its info.
  Future<ServerInfo> probe(String url) => _client(normaliseServerUrl(url), null).serverInfo();

  Future<void> signIn(String server, String email, String password) async {
    final base = normaliseServerUrl(server);
    final client = _client(base, null);
    final result = await client.login(email.trim(), password, deviceName);
    await _store(base, client, result);
  }

  Future<void> signUp(String server, String name, String email, String password) async {
    final base = normaliseServerUrl(server);
    final client = _client(base, null);
    final result = await client.register(name.trim(), email.trim(), password, deviceName);
    await _store(base, client, result);
  }

  Future<void> _store(String base, ApiClient client, AuthResult result) async {
    client.token = result.token;
    _api = client;
    serverUrl = base;
    user = result.user;
    try {
      serverInfo = await client.serverInfo();
    } on ApiException catch (_) {
      serverInfo = null;
    }
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_kServer, base);
    await prefs.setString(_kToken, result.token);
    await prefs.setString(_kUser, jsonEncode(result.user.toJson()));
    notifyListeners();
  }

  Future<void> signOut() async {
    try {
      await _api?.logout();
    } on ApiException catch (_) {
      // Token may already be invalid or we're offline; sign out locally anyway.
    }
    await signOutLocally();
  }

  Future<void> signOutLocally() async {
    if (_api == null && user == null) return;
    _api = null;
    user = null;
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_kToken);
    await prefs.remove(_kUser);
    notifyListeners();
  }
}
