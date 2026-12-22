import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// Receives links shared to the app from other Android apps ("Share → Linkvault").
///
/// The native side lives in android/app/src/main/kotlin/.../MainActivity.kt (copied from
/// platform_overrides by tool/setup_platforms.sh). On web and iOS this does nothing; iOS needs a
/// Share Extension target (see README → Roadmap).
class ShareReceiver {
  static const _channel = MethodChannel('linkvault/share');

  static bool get supported => !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  /// Calls [onShare] with shared text now (if the app was opened by a share) and on every later share.
  static Future<void> listen(void Function(String text) onShare) async {
    if (kIsWeb) {
      // Installed web app (PWA): manifest.json's share_target opens /?title=…&text=…&url=…
      final q = Uri.base.queryParameters;
      final shared = [q['url'], q['text']].whereType<String>().join(' ').trim();
      if (shared.isNotEmpty) onShare(shared);
      return;
    }
    if (!supported) return;
    _channel.setMethodCallHandler((call) async {
      if (call.method == 'onShare' && call.arguments is String) {
        onShare(call.arguments as String);
      }
      return null;
    });
    try {
      final initial = await _channel.invokeMethod<String>('getInitialShare');
      if (initial != null && initial.isNotEmpty) onShare(initial);
    } on MissingPluginException {
      // Native side not installed (platform folder not patched). Sharing just won't work.
    } on PlatformException {
      // Ignore.
    }
  }

  static void stop() {
    if (supported) _channel.setMethodCallHandler(null);
  }
}
