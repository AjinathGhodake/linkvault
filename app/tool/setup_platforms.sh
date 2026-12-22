#!/usr/bin/env bash
# Generates the android/, ios/ and web/ platform folders with `flutter create`, then applies
# Linkvault's Android share-sheet support and (on macOS) lets iOS talk to http:// LAN servers.
# Safe to re-run.
set -euo pipefail
cd "$(dirname "$0")/.."

flutter create . --org com.linkvault --project-name linkvault --platforms=android,ios,web

# flutter create may add a counter-app sample test that doesn't match this app.
if [[ -f test/widget_test.dart ]] && grep -q "MyApp" test/widget_test.dart; then rm test/widget_test.dart; fi

# Android: share sheet + INTERNET permission + cleartext for LAN servers.
cp platform_overrides/android/AndroidManifest.xml android/app/src/main/AndroidManifest.xml
mkdir -p android/app/src/main/kotlin/com/linkvault/linkvault
cp platform_overrides/android/MainActivity.kt android/app/src/main/kotlin/com/linkvault/linkvault/MainActivity.kt

# Android: launcher icon.
cp -R platform_overrides/android/res/. android/app/src/main/res/

# iOS: allow plain-http servers (e.g. http://192.168.1.20:3000). Remove if you only use https.
PLIST=ios/Runner/Info.plist
if [[ "$(uname)" == "Darwin" && -f "$PLIST" ]]; then
  if ! /usr/libexec/PlistBuddy -c "Print :NSAppTransportSecurity" "$PLIST" >/dev/null 2>&1; then
    /usr/libexec/PlistBuddy -c "Add :NSAppTransportSecurity dict" "$PLIST"
    /usr/libexec/PlistBuddy -c "Add :NSAppTransportSecurity:NSAllowsArbitraryLoads bool true" "$PLIST"
    echo "iOS: allowed http:// servers in $PLIST"
  fi
fi

flutter pub get
echo
echo "Done. Try:  flutter run -d chrome   or   flutter run -d android"
