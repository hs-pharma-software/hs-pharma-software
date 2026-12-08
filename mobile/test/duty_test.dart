import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mavin_business/core/api.dart';
import 'package:mavin_business/core/duty.dart';
import 'package:mavin_business/core/local_store.dart';

class Fake {
  bool down = false;
  final sent = <Map<String, dynamic>>[];
  MockClient get client => MockClient((req) async {
        if (down) throw http.ClientException('no network');
        sent.add(jsonDecode(req.body) as Map<String, dynamic>);
        return http.Response('{}', 200);
      });
  List<String> get actions => [for (final s in sent) s['action'] as String];
}

class Phone implements FixSource {
  String? refused;
  final fixes = StreamController<Fix>.broadcast();
  @override
  Future<String?> problem() async => refused;
  @override
  Stream<Fix> watch() => fixes.stream;
}

Future<void> settle() => Future<void>.delayed(const Duration(milliseconds: 20));

void main() {
  test('location falls back to the second service only when asked to, and stops with its listener', () async {
    final opened = <bool>[];
    final cancelled = <bool>[];
    final sources = <bool, StreamController<int>>{};
    final got = <int>[];
    final errors = <Object>[];
    final sub = withFallback<int>(
      (second) {
        opened.add(second);
        return (sources[second] = StreamController<int>(onCancel: () => cancelled.add(second))).stream;
      },
      (e) async => e == 'disabled',
    ).listen(got.add, onError: errors.add);

    sources[false]!.addError('disabled');
    await pumpEventQueue();
    expect(opened, [false, true]);
    expect(cancelled, [false]);
    expect(errors, isEmpty);

    sources[true]!.add(1);
    sources[true]!.addError('disabled');
    await pumpEventQueue();
    expect(got, [1]);
    expect(errors, ['disabled']);

    await sub.cancel();
    expect(cancelled, [false, true]);
  });

  var now = DateTime.utc(2026, 12, 8, 9);
  Fix fix() => Fix(lat: 31.5, lng: 74.3, accuracy: 10, takenAt: now);

  test('without permission the salesman does not go on duty and nothing is sent', () async {
    final server = Fake();
    final duty = DutyTracker(api: Api(client: server.client), store: MemoryStore(), source: Phone()..refused = 'Location was not allowed.');
    await duty.start();
    expect(duty.onDuty, isFalse);
    expect(duty.problem, 'Location was not allowed.');
    expect(server.sent, isEmpty);
  });

  test('readings taken without internet survive a restart and go in order with their age', () async {
    final server = Fake();
    final store = MemoryStore();
    final phone = Phone();
    now = DateTime.utc(2026, 12, 8, 9);
    final duty = DutyTracker(api: Api(client: server.client), store: store, source: phone, clock: () => now, every: const Duration(hours: 1));
    await duty.start();
    server.down = true;
    for (var i = 0; i < 3; i++) {
      phone.fixes.add(fix());
      await settle();
      now = now.add(const Duration(seconds: 30));
    }
    expect(duty.waiting, 3);
    duty.dispose();

    server.down = false;
    now = DateTime.utc(2026, 12, 8, 10);
    final again = DutyTracker(api: Api(client: server.client), store: store, source: Phone(), clock: () => now, every: const Duration(hours: 1));
    await again.restore();
    expect(again.onDuty, isTrue);
    expect(again.waiting, 0);
    final points = (server.sent.last['points'] as List).cast<Map<String, dynamic>>();
    expect([for (final p in points) p['ageSeconds']], [3600, 3570, 3540]);
    again.dispose();
  });

  test('going off duty without internet is sent after the readings', () async {
    final server = Fake();
    final phone = Phone();
    final duty = DutyTracker(api: Api(client: server.client), store: MemoryStore(), source: phone, clock: () => now, every: const Duration(hours: 1));
    await duty.start();
    server.down = true;
    phone.fixes.add(fix());
    await settle();
    await duty.stop();
    expect([duty.onDuty, duty.waiting], [false, 1]);
    expect(phone.fixes.hasListener, isFalse);

    server.down = false;
    await duty.send();
    expect(server.actions, ['start', 'points', 'stop']);
    await duty.send();
    expect(server.actions.length, 3);
  });
}
