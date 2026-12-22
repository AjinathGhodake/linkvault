# Windows version of setup_platforms.sh. Run from PowerShell:  ./tool/setup_platforms.ps1
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

flutter create . --org com.linkvault --project-name linkvault --platforms=android,ios,web

# flutter create may add a counter-app sample test that doesn't match this app.
if ((Test-Path test/widget_test.dart) -and (Select-String -Path test/widget_test.dart -Pattern "MyApp" -Quiet)) {
  Remove-Item test/widget_test.dart
}

Copy-Item platform_overrides/android/AndroidManifest.xml android/app/src/main/AndroidManifest.xml -Force
New-Item -ItemType Directory -Force -Path android/app/src/main/kotlin/com/linkvault/linkvault | Out-Null
Copy-Item platform_overrides/android/MainActivity.kt android/app/src/main/kotlin/com/linkvault/linkvault/MainActivity.kt -Force
Copy-Item platform_overrides/android/res/* android/app/src/main/res -Recurse -Force

flutter pub get
Write-Host ""
Write-Host "Done. Try:  flutter run -d chrome   or   flutter run -d android"
Write-Host "(iOS builds need a Mac; run tool/setup_platforms.sh there.)"
