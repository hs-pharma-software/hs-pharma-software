import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// What the phone remembers: the owner's sign-in and the customer's recent
/// orders (shop, code, tracking key). Never a document or its name.
class Store {
  Store([this._storage = const FlutterSecureStorage()]);
  final FlutterSecureStorage _storage;

  /// Small settings such as the language.
  Future<String?> read(String key) => _storage.read(key: key);
  Future<void> write(String key, String value) => _storage.write(key: key, value: value);
  Future<void> clearOrders() => _storage.delete(key: 'orders');

  Future<String?> ownerToken() => _storage.read(key: 'owner');
  Future<void> setOwnerToken(String? token) => token == null ? _storage.delete(key: 'owner') : _storage.write(key: 'owner', value: token);

  Future<List<Map<String, dynamic>>> orders() async {
    final raw = await _storage.read(key: 'orders');
    if (raw == null) return [];
    try {
      return (jsonDecode(raw) as List).cast<Map<String, dynamic>>();
    } catch (_) {
      return [];
    }
  }

  Future<void> addOrder({required String shop, required String code, required String token}) async {
    final list = await orders();
    list.insert(0, {'shop': shop, 'code': code, 'token': token, 'at': DateTime.now().toIso8601String()});
    await _storage.write(key: 'orders', value: jsonEncode(list.take(20).toList()));
  }
}
