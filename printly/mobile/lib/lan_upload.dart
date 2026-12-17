import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';

import 'lan.dart';
import 'lan_store.dart';

/// How far a file has got on its way to the computer.
class LanProgress {
  const LanProgress(this.sent, this.total, this.bytesPerSecond);
  final int sent, total;
  final double bytesPerSecond;
  double get fraction => total == 0 ? 0 : sent / total;
}

/// The customer pressed Cancel.
class LanCancelled implements Exception {}

/// The computer no longer has the part of the file it had received (it was restarted a day later, or its folder was cleaned).
/// The customer chooses to send the file again from the start.
class LanRestart implements Exception {
  LanRestart(this.message);
  final String message;
}

class _DigestCatcher implements Sink<Digest> {
  Digest? value;
  @override
  void add(Digest data) => value = data;
  @override
  void close() {}
}

/// "12.3 MB": decimal megabytes, the way the limit is written.
String lanBytes(int n) {
  if (n >= 1000000000) return '${(n / 1e9).toStringAsFixed(2)} GB';
  if (n >= 1000000) return '${(n / 1e6).toStringAsFixed(1)} MB';
  if (n >= 1000) return '${(n / 1e3).toStringAsFixed(0)} KB';
  return '$n B';
}

String lanSpeed(double bytesPerSecond) => bytesPerSecond <= 0 ? '' : '${lanBytes(bytesPerSecond.round())}/s';

/// Copies a picked file into this app's own folder and works out its SHA-256 on the way, a piece at a time, so a 500 MB file needs no more
/// memory than a small one. Stops and removes the copy if the file turns out to be bigger than [limit].
Future<({String path, int size, String sha})> keepStreamed(LanStore store, String id, Stream<List<int>> source, {int limit = lanMaxBytes}) async {
  final file = await store.fileFor(id);
  final sink = file.openWrite();
  final catcher = _DigestCatcher();
  final hash = sha256.startChunkedConversion(catcher);
  var size = 0;
  try {
    await for (final piece in source) {
      size += piece.length;
      if (size > limit) throw LanError('That file is bigger than ${limit ~/ 1000000} MB. Send a smaller one.');
      hash.add(piece);
      sink.add(piece);
    }
    hash.close();
    await sink.flush();
    await sink.close();
  } catch (_) {
    try {
      await sink.close();
    } catch (_) {}
    if (await file.exists()) await file.delete();
    rethrow;
  }
  return (path: file.path, size: size, sha: catcher.value.toString());
}

/// Sends the job's file to the computer in pieces, from the place the computer says it has reached, so a cut in the Wi-Fi costs one piece and
/// not the whole file. The same job number is used every time, so the computer never makes a second queue entry.
///
/// Returns what the computer says about the job once it holds the whole, checked file. Throws [LanError] (unreachable: true) when the Wi-Fi
/// drops, [LanRestart] when the computer lost the part it had, and [LanCancelled] after Cancel.
Future<Map<String, dynamic>> uploadJob(LanLink link, Station s, LanJob job, {void Function(LanProgress)? onProgress, bool Function()? cancelled, bool restart = false}) async {
  final file = File(job.path);
  if (!await file.exists()) throw LanError('This phone no longer has the file. Remove this and choose it again.');
  final size = await file.length();
  final client = pinnedClient(s.fingerprint);
  client.idleTimeout = const Duration(seconds: 20);
  RandomAccessFile? raf;
  try {
    int offset;
    if (job.sent > 0 && !restart) {
      final place = await link.uploadPlace(s, job.id, client);
      if (place == null) throw LanRestart('The computer no longer has the part it received. Tap Restart to send the file again from the start.');
      if (place['done'] == true) return place;
      offset = (place['offset'] as num).toInt();
    } else {
      final begun = await link.beginUpload(s, job.id, size, job.sha, job.name, job.options, client);
      if (begun['done'] == true) return begun;
      offset = (begun['offset'] as num?)?.toInt() ?? 0;
    }
    raf = await file.open();
    final clock = Stopwatch()..start();
    var lastMark = 0, lastBytes = offset;
    var speed = 0.0;
    onProgress?.call(LanProgress(offset, size, 0));
    while (offset < size) {
      if (cancelled?.call() ?? false) throw LanCancelled();
      final length = size - offset < lanPiece ? size - offset : lanPiece;
      await raf.setPosition(offset);
      final Uint8List piece = await raf.read(length);
      try {
        final r = await link.sendPiece(s, job.id, offset, piece, client);
        offset = (r['offset'] as num).toInt();
      } on LanError catch (e) {
        // The computer is at a different place than this phone thought (a piece half arrived before a cut): carry on from its place.
        if ((e.status == 409 || e.status == 400) && e.data['offset'] is num) {
          offset = (e.data['offset'] as num).toInt();
        } else if (e.status == 404 && e.data['restart'] == true) {
          throw LanRestart('The computer no longer has the part it received. Tap Restart to send the file again from the start.');
        } else {
          rethrow;
        }
      }
      job.sent = offset;
      final ms = clock.elapsedMilliseconds;
      if (ms - lastMark >= 700) {
        final now = (offset - lastBytes) * 1000 / (ms - lastMark);
        speed = speed == 0 ? now : speed * 0.6 + now * 0.4;
        lastMark = ms;
        lastBytes = offset;
      }
      onProgress?.call(LanProgress(offset, size, speed));
    }
    if (cancelled?.call() ?? false) throw LanCancelled();
    try {
      return await link.finishUpload(s, job.id, client);
    } on LanError catch (e) {
      if (e.data['restart'] == true) {
        job.sent = 0;
        throw LanRestart(e.message);
      }
      rethrow;
    }
  } finally {
    await raf?.close();
    client.close(force: true);
  }
}
