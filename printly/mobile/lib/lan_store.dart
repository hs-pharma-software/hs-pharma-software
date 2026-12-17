import 'dart:convert';
import 'dart:io';

import 'package:path_provider/path_provider.dart';

import 'lan.dart';
import 'store.dart';

/// A job this phone sent (or is sending) to a computer.
class LanJob {
  LanJob({required this.id, required this.stationId, required this.name, required this.options, required this.path, this.state = 'sending', this.detail = '', DateTime? at, this.size = 0, this.sha = '', this.sent = 0}) : at = at ?? DateTime.now();
  final String id, stationId, name, path;
  final Map<String, String> options;
  String state, detail;
  final DateTime at;

  /// Size and checksum of the kept file, and how much of it the computer has confirmed, so a send can carry on where it stopped.
  int size, sent;
  String sha;

  /// Only while a send is running on this screen.
  double speed = 0;
  bool running = false;

  Map<String, dynamic> toJson() => {'id': id, 'station': stationId, 'name': name, 'options': options, 'path': path, 'state': state, 'detail': detail, 'at': at.toIso8601String(), 'size': size, 'sha': sha, 'sent': sent};
  factory LanJob.fromJson(Map<String, dynamic> j) => LanJob(
        id: j['id'] as String,
        stationId: j['station'] as String,
        name: j['name'] as String,
        options: (j['options'] as Map).cast<String, String>(),
        path: j['path'] as String,
        state: j['state'] as String,
        detail: (j['detail'] as String?) ?? '',
        at: DateTime.parse(j['at'] as String),
        size: (j['size'] as num?)?.toInt() ?? 0,
        sha: (j['sha'] as String?) ?? '',
        sent: (j['sent'] as num?)?.toInt() ?? 0,
      );
}

/// Paired computers (their secrets go in the phone's secure storage) and the
/// jobs sent to them. A job keeps its own copy of the PDF until it is finished,
/// so a retry after the Wi-Fi drops sends the same file under the same number.
class LanStore {
  LanStore(this._store, [Future<Directory> Function()? root]) : _root = root ?? getApplicationDocumentsDirectory;
  final Store _store;
  final Future<Directory> Function() _root;

  Future<Directory> _dir() async => Directory('${(await _root()).path}/lan').create(recursive: true);

  Future<List<Station>> stations() async {
    final raw = await _store.read('lan_stations');
    if (raw == null) return [];
    try {
      return [for (final j in jsonDecode(raw) as List) Station.fromJson(j as Map<String, dynamic>)];
    } catch (_) {
      return [];
    }
  }

  Future<void> saveStations(List<Station> list) => _store.write('lan_stations', jsonEncode([for (final s in list) s.toJson()]));

  Future<void> addStation(Station s) async => saveStations([s, ...(await stations()).where((x) => x.id != s.id)]);

  Future<void> removeStation(String id) async => saveStations((await stations()).where((s) => s.id != id).toList());

  Future<List<LanJob>> jobs() async {
    final file = File('${(await _dir()).path}/jobs.json');
    if (!await file.exists()) return [];
    try {
      return [for (final j in jsonDecode(await file.readAsString()) as List) LanJob.fromJson(j as Map<String, dynamic>)];
    } catch (_) {
      return [];
    }
  }

  Future<void> saveJobs(List<LanJob> jobs) async {
    final file = File('${(await _dir()).path}/jobs.json');
    final temp = File('${file.path}.tmp');
    await temp.writeAsString(jsonEncode([for (final j in jobs.take(50)) j.toJson()]), flush: true);
    await temp.rename(file.path);
  }

  /// Where this job's private copy of the file goes.
  Future<File> fileFor(String id) async => File('${(await _dir()).path}/$id.pdf');

  /// Keeps a private copy of the file for this job.
  Future<String> keepFile(String id, List<int> bytes) async {
    final file = File('${(await _dir()).path}/$id.pdf');
    await file.writeAsBytes(bytes, flush: true);
    return file.path;
  }

  Future<void> dropFile(LanJob job) async {
    final f = File(job.path);
    if (await f.exists()) await f.delete();
  }
}
