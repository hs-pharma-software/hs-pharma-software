import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:printly/lan.dart';
import 'package:printly/lan_store.dart';
import 'package:printly/lan_upload.dart';

import 'features_test.dart' show MemoryStore;

/// A small, whole PDF of about [extra] bytes more than the minimum.
Uint8List pdf(int extra) {
  final head = ascii.encode('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n');
  final tail = ascii.encode('trailer<</Root 1 0 R>>\n%%EOF\n');
  return Uint8List.fromList([...head, ...List.filled(extra, 0x20), ...tail]);
}

void main() {
  late Directory dir;
  late LanStore store;
  setUp(() {
    dir = Directory.systemTemp.createTempSync('lan-up');
    store = LanStore(MemoryStore(), () async => dir);
  });
  tearDown(() => dir.deleteSync(recursive: true));

  test('the limit is exactly 500,000,000 bytes', () {
    expect(lanMaxBytes, 500000000);
  });

  test('a file is kept and its checksum worked out in pieces', () async {
    final data = pdf(100000);
    final pieces = Stream.fromIterable([for (var i = 0; i < data.length; i += 7000) data.sublist(i, i + 7000 > data.length ? data.length : i + 7000)]);
    final kept = await keepStreamed(store, 'job1', pieces);
    expect(kept.size, data.length);
    expect(kept.sha, sha256.convert(data).toString());
    expect(File(kept.path).readAsBytesSync(), data);
  });

  test('a file exactly at the limit is kept; one byte more is refused and leaves nothing', () async {
    Stream<List<int>> of(int n) async* {
      var left = n;
      while (left > 0) {
        final k = left < 1000 ? left : 1000;
        yield List.filled(k, 1);
        left -= k;
      }
    }

    final ok = await keepStreamed(store, 'ok', of(5000), limit: 5000);
    expect(ok.size, 5000);
    await expectLater(keepStreamed(store, 'big', of(5001), limit: 5000), throwsA(isA<LanError>()));
    expect(File('${dir.path}/lan/big.pdf').existsSync(), isFalse);
  });

  test('sizes and speeds are written in plain words', () {
    expect(lanBytes(500000000), '500.0 MB');
    expect(lanBytes(1500), '2 KB');
    expect(lanSpeed(0), '');
    expect(lanSpeed(8200000), '8.2 MB/s');
    expect(lanStateLabel('paused'), 'Paused');
    expect(lanStateLabel('restart'), 'Needs restart');
  });

  group('against the real receiver of PrintLey Shop', () {
    Process? server;
    final lines = StreamController<String>.broadcast();
    late Station station;
    late LanLink link;

    Future<String> ask(String command) async {
      final next = lines.stream.firstWhere((l) => l.startsWith('COUNT'));
      server!.stdin.writeln(command);
      return next.timeout(const Duration(seconds: 10));
    }

    setUpAll(() async {
      final root = Directory.current.parent.path;
      try {
        server = await Process.start('node', ['desktop/test/serve-lan.ts'], workingDirectory: root);
      } catch (_) {
        server = null;
        return;
      }
      final readyLine = Completer<String>();
      server!.stdout.transform(utf8.decoder).transform(const LineSplitter()).listen((l) {
        if (l.startsWith('READY') && !readyLine.isCompleted) readyLine.complete(l);
        lines.add(l);
      });
      server!.stderr.drain<void>();
      final ready = await readyLine.future.timeout(const Duration(seconds: 60));
      final info = jsonDecode(ready.substring(6)) as Map<String, dynamic>;
      link = LanLink(host: '127.0.0.1', port: info['port'] as int, fingerprint: info['fp'] as String);
      final hi = await link.hello();
      final device = newJobId();
      final paired = await link.pair(info['token'] as String, device, 'Test phone');
      station = Station(id: hi['id'] as String, name: 'Test', fingerprint: link.fingerprint, deviceId: device, secret: paired['secret'] as String, hosts: ['127.0.0.1'], port: link.port);
    });
    tearDownAll(() {
      server?.stdin.writeln('quit');
    });

    Future<LanJob> make(String id, int extra) async {
      final data = pdf(extra);
      final kept = await keepStreamed(store, id, Stream.value(data));
      return LanJob(id: id, stationId: station.id, name: 'Test.pdf', options: {'copies': '1', 'colour': '0', 'duplex': 'none', 'pay': 'cash'}, path: kept.path, size: kept.size, sha: kept.sha);
    }

    test('hello says the computer takes pieces and 500 MB', () async {
      if (server == null) return markTestSkipped('node is not available');
      final hi = await link.hello();
      expect(link.version, 2);
      expect(hi['maxBytes'], 500000000);
    });

    test('a file goes in pieces with progress, and sending it again (lost acknowledgement) makes no second job', () async {
      if (server == null) return markTestSkipped('node is not available');
      final id = newJobId();
      final job = await make(id, 5 * 1024 * 1024); // three pieces
      final seen = <int>[];
      final r = await uploadJob(link, station, job, onProgress: (p) => seen.add(p.sent));
      expect(r['state'], 'awaiting_approval');
      expect(seen.first, 0);
      expect(seen.last, job.size);
      expect(seen.length, greaterThan(2));
      final again = await uploadJob(link, station, job); // the answer was lost on the way: the phone asks again
      expect(again['id'], r['id']);
      expect((await ask('count')).split(' ')[1], '1');
    });

    test('a cut part way carries on from the computer\'s place, with one job at the end', () async {
      if (server == null) return markTestSkipped('node is not available');
      final id = newJobId();
      final job = await make(id, 5 * 1024 * 1024);
      var stop = false;
      await expectLater(uploadJob(link, station, job, cancelled: () => stop, onProgress: (p) { if (p.sent >= lanPiece) stop = true; }), throwsA(isA<LanCancelled>()));
      expect(job.sent, greaterThanOrEqualTo(lanPiece));
      expect(job.sent, lessThan(job.size));
      final before = job.sent;
      final started = <int>[];
      final r = await uploadJob(link, station, job, onProgress: (p) => started.add(p.sent));
      expect(started.first, before, reason: 'resumed from the confirmed place, not from zero');
      expect(r['state'], 'awaiting_approval');
      final count = (await ask('count')).split(' ');
      expect(count[1], '2'); // this one and the first test's
      expect(count[2], '0'); // nothing half-received is left
    });

    test('a computer that lost the part it had asks for a restart, and restarting sends the whole file', () async {
      if (server == null) return markTestSkipped('node is not available');
      final id = newJobId();
      final job = await make(id, 3 * 1024 * 1024);
      var stop = false;
      await expectLater(uploadJob(link, station, job, cancelled: () => stop, onProgress: (p) { if (p.sent >= lanPiece) stop = true; }), throwsA(isA<LanCancelled>()));
      await link.dropUpload(station, id); // the computer's partial file is gone
      await expectLater(uploadJob(link, station, job), throwsA(isA<LanRestart>()));
      final r = await uploadJob(link, station, job, restart: true);
      expect(r['state'], 'awaiting_approval');
    });

    test('one byte over 500,000,000 is refused by the computer with a clear message', () async {
      if (server == null) return markTestSkipped('node is not available');
      final client = pinnedClient(link.fingerprint);
      try {
        await link.beginUpload(station, newJobId(), 500000000, 'a' * 64, 'X.pdf', {}, client);
        await expectLater(link.beginUpload(station, newJobId(), 500000001, 'a' * 64, 'X.pdf', {}, client), throwsA(isA<LanError>().having((e) => e.status, 'status', 413).having((e) => e.message, 'message', contains('500 MB'))));
      } finally {
        client.close(force: true);
      }
    });
  });
}
