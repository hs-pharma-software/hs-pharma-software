import 'dart:convert';
import 'dart:math';

import 'package:flutter_test/flutter_test.dart';
import 'package:printly/lan.dart';

String link(Map<String, dynamic> m) => 'printleylan://pair?d=${base64Url.encode(utf8.encode(jsonEncode(m)))}';

void main() {
  final good = {'v': 1, 'id': 'abc', 'n': 'Counter 1', 'fp': 'a' * 64, 'h': ['192.168.1.20', '8.8.8.8'], 'p': 47650, 't': 'tok', 'e': 4102444800000};

  test('a pairing code is read, and only local addresses are kept', () {
    final c = PairingCode.parse(link(good))!;
    expect(c.name, 'Counter 1');
    expect(c.hosts, ['192.168.1.20']);
    expect(c.port, 47650);
    expect(c.token, 'tok');
  });

  test('anything else is not a pairing code', () {
    expect(PairingCode.parse('https://printley.mavin.pk/p/shop'), isNull);
    expect(PairingCode.parse('printleylan://pair?d=zzz'), isNull);
    expect(PairingCode.parse(link({...good, 'fp': 'xyz'})), isNull);
    expect(PairingCode.parse(link({...good, 'v': 2})), isNull);
  });

  test('only home and shop network addresses are contacted', () {
    for (final ok in ['192.168.0.9', '10.1.2.3', '172.16.0.1', '172.31.9.9']) {
      expect(isLocalAddress(ok), isTrue, reason: ok);
    }
    for (final bad in ['8.8.8.8', '172.32.0.1', '1.1.1.1', 'example.com', '300.1.1.1']) {
      expect(isLocalAddress(bad), isFalse, reason: bad);
    }
  });

  test('states are shown in the shop owner\'s words', () {
    expect(lanStateLabel('queued'), 'Queued on Desktop');
    expect(lanStateLabel('awaiting_approval'), 'Awaiting Approval');
    expect(lanStateLabel('sent'), 'Sent to Printer');
    expect(lanStateLabel('needs_attention'), 'Needs Attention');
    expect(lanStateLabel('printed'), 'Printed');
    expect(lanStateFinal('printed'), isTrue);
    expect(lanStateFinal('sent'), isFalse);
  });

  test('job numbers are valid and different each time', () {
    final ids = {for (var i = 0; i < 50; i++) newJobId(Random(i))};
    expect(ids.length, 50);
    for (final id in ids) {
      expect(RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$').hasMatch(id), isTrue, reason: id);
    }
  });
}
