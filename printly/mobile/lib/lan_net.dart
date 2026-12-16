import 'package:flutter/services.dart';

/// Android-only helpers for offline LAN printing.
class LanNet {
  static const _channel = MethodChannel('pk.mavin.printly/lan');

  /// Asks for the "nearby devices on the local network" permission where the phone has one.
  static Future<bool> permission() async {
    try {
      return await _channel.invokeMethod<bool>('permission') ?? true;
    } catch (_) {
      return true;
    }
  }

  /// Sends this app's traffic over Wi-Fi, even with mobile data on. False if there is no Wi-Fi.
  static Future<bool> bindWifi() async {
    try {
      return await _channel.invokeMethod<bool>('bindWifi') ?? false;
    } catch (_) {
      // Not Android (or no channel): the system's own routing is used.
      return true;
    }
  }

  static Future<void> unbind() async {
    try {
      await _channel.invokeMethod('unbind');
    } catch (_) {}
  }

  /// Runs [job] with traffic on Wi-Fi, then puts normal routing back.
  static Future<T> onWifi<T>(Future<T> Function() job) async {
    await bindWifi();
    try {
      return await job();
    } finally {
      await unbind();
    }
  }
}
