import 'dart:convert';
import 'dart:io';

import 'package:path_provider/path_provider.dart';

/// Small records kept on the phone for use without internet, in the app's
/// private storage. Never passwords or the session token (those stay in the
/// Keystore). One store per business, branch and login, so nothing entered by
/// one is shown or sent as another.
abstract class LocalStore {
  Future<Map<String, dynamic>?> read(String name);
  Future<void> write(String name, Map<String, dynamic> value);
  Future<void> delete(String name);
}

class MemoryStore implements LocalStore {
  final Map<String, String> _kept = {};
  @override
  Future<Map<String, dynamic>?> read(String name) async => _kept[name] == null ? null : jsonDecode(_kept[name]!) as Map<String, dynamic>;
  @override
  Future<void> write(String name, Map<String, dynamic> value) async => _kept[name] = jsonEncode(value);
  @override
  Future<void> delete(String name) async => _kept.remove(name);
}

class FileStore implements LocalStore {
  FileStore(this.scope);
  final String scope;
  Future<void> _last = Future.value();

  Future<File> _file(String name) async {
    final root = await getApplicationSupportDirectory();
    final safe = scope.replaceAll(RegExp(r'[^A-Za-z0-9._-]'), '_');
    return File('${root.path}/offline/$safe/$name.json');
  }

  @override
  Future<Map<String, dynamic>?> read(String name) async {
    await _last.catchError((_) {});
    final f = await _file(name);
    if (!await f.exists()) return null;
    try {
      return jsonDecode(await f.readAsString()) as Map<String, dynamic>;
    } on FormatException {
      return null;
    }
  }

  /// Writes follow one another, and each replaces the file whole, so a stopped app never leaves half a record.
  @override
  Future<void> write(String name, Map<String, dynamic> value) {
    final text = jsonEncode(value);
    return _last = _last.catchError((_) {}).then((_) async {
      final f = await _file(name);
      await f.parent.create(recursive: true);
      final tmp = File('${f.path}.tmp');
      await tmp.writeAsString(text, flush: true);
      await tmp.rename(f.path);
    });
  }

  @override
  Future<void> delete(String name) => _last = _last.catchError((_) {}).then((_) async {
        final f = await _file(name);
        if (await f.exists()) await f.delete();
      });
}
