import 'dart:io';

import 'package:path_provider/path_provider.dart';

/// The person's own files, kept in the app's private folder on this phone.
class Shelf {
  Shelf([Future<Directory> Function()? root]) : _root = root ?? getApplicationDocumentsDirectory;
  final Future<Directory> Function() _root;

  Future<Directory> _folder() async => Directory('${(await _root()).path}/shelf').create(recursive: true);

  /// Newest first.
  Future<List<File>> list() async {
    final files = await (await _folder()).list().where((e) => e is File && !fileName(e).startsWith(_saving)).cast<File>().toList();
    final changed = {for (final f in files) f.path: f.lastModifiedSync()};
    return files..sort((a, b) => changed[b.path]!.compareTo(changed[a.path]!));
  }

  /// Saves without ever writing over a file that is already there.
  Future<File> add(String name, List<int> bytes) async {
    final folder = await _folder();
    final clean = safeName(name);
    final dot = clean.lastIndexOf('.');
    final base = dot > 0 ? clean.substring(0, dot) : clean;
    final ext = dot > 0 ? clean.substring(dot) : '';
    var file = File('${folder.path}/$clean');
    for (var n = 2; await file.exists(); n++) {
      file = File('${folder.path}/$base ($n)$ext');
    }
    return file.writeAsBytes(bytes, flush: true);
  }

  static const _saving = '.saving-';

  /// Saves an edit over the file it came from (a Save, not a Save As). The new bytes are written beside it first and
  /// swapped in, so a failure half way leaves the old file whole. When the edit changes the type (a photo that becomes
  /// a PDF) the name's ending changes and the old file goes; another file is never written over.
  Future<File> replace(File file, List<int> bytes, {String? ext}) async {
    final folder = await _folder();
    final old = fileName(file);
    final dot = old.lastIndexOf('.');
    final base = dot > 0 ? old.substring(0, dot) : old;
    final newExt = ext ?? (dot > 0 ? old.substring(dot) : '');
    var target = File('${folder.path}/$base$newExt');
    if (target.path != file.path) {
      for (var n = 2; await target.exists(); n++) {
        target = File('${folder.path}/$base ($n)$newExt');
      }
    }
    final temp = File('${folder.path}/$_saving${DateTime.now().microsecondsSinceEpoch}');
    await temp.writeAsBytes(bytes, flush: true);
    try {
      final saved = await temp.rename(target.path);
      if (target.path != file.path && await file.exists()) await file.delete();
      return saved;
    } catch (_) {
      if (await temp.exists()) await temp.delete();
      rethrow;
    }
  }

  Future<void> delete(File file) async {
    if (await file.exists()) await file.delete();
  }

  Future<void> clear() async {
    for (final file in await list()) {
      await delete(file);
    }
  }
}

/// A name that can't climb out of the folder.
String safeName(String name) {
  var clean = name.split(RegExp(r'[/\\]')).last.replaceAll(RegExp(r'[\x00-\x1f:*?"<>|]'), '').trim();
  while (clean.startsWith('.')) {
    clean = clean.substring(1);
  }
  if (clean.length > 80) clean = clean.substring(clean.length - 80);
  return clean.isEmpty ? 'file' : clean;
}

String fileName(File file) => file.uri.pathSegments.last;

String fileSize(int bytes) => bytes >= 1024 * 1024 ? '${(bytes / 1024 / 1024).toStringAsFixed(1)} MB' : '${(bytes / 1024).ceil()} KB';

/// "Scan 11-12 0108"
String stamp(String what, [DateTime? at]) {
  final d = at ?? DateTime.now();
  String two(int n) => n.toString().padLeft(2, '0');
  return '$what ${two(d.day)}-${two(d.month)} ${two(d.hour)}${two(d.minute)}';
}
