import 'package:flutter/services.dart';
import 'package:geolocator/geolocator.dart';

import 'duty.dart';

/// Android's location service. Readings run in a foreground service with a
/// notification for as long as the salesman is on duty, and stop with it.
class PhoneFixes implements FixSource {
  static const _channel = MethodChannel('pk.mavin.business/permissions');

  static Future<bool> _locationOn() async => await _channel.invokeMethod<bool>('locationOn') ?? false;

  @override
  Future<String?> problem() async {
    if (!await _locationOn()) return 'Location is turned off. Turn it on, then try again.';
    var p = await Geolocator.checkPermission();
    if (p == LocationPermission.denied) p = await Geolocator.requestPermission();
    if (p == LocationPermission.denied) return 'Location was not allowed. Allow it to go on duty.';
    if (p == LocationPermission.deniedForever) return 'Location is blocked for MAVIN Business. Allow it in the phone\'s settings.';
    // So the on-duty notification can be seen (Android 13 and later). Duty works without it.
    try {
      await _channel.invokeMethod<void>('notifications');
    } on PlatformException {
      // Not asked: Android still shows that location is in use.
    } on MissingPluginException {
      // Not on a phone.
    }
    return null;
  }

  /// Google's location service first. It reports "disabled" when it wants to ask
  /// for a setting (Google location accuracy off) and has no screen to ask on, so
  /// with location still on, Android's own service takes over.
  @override
  Stream<Fix> watch() => withFallback<Position>(
        (androidOnly) => Geolocator.getPositionStream(locationSettings: _settings(androidOnly)),
        (e) async => e is LocationServiceDisabledException && await _locationOn(),
      ).map((p) => Fix(lat: p.latitude, lng: p.longitude, accuracy: p.accuracy, takenAt: p.timestamp));

  static AndroidSettings _settings(bool androidOnly) => AndroidSettings(
        accuracy: LocationAccuracy.high,
        distanceFilter: 0,
        forceLocationManager: androidOnly,
        intervalDuration: const Duration(seconds: 30),
        foregroundNotificationConfig: const ForegroundNotificationConfig(
          notificationTitle: 'On duty',
          notificationText: 'MAVIN Business is sharing your location. Go off duty in the app to stop.',
          notificationChannelName: 'On duty',
          enableWakeLock: true,
          setOngoing: true,
        ),
      );
}
