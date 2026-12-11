import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:printly/api.dart';
import 'package:printly/customer.dart';
import 'package:printly/store.dart';

class MemoryStore extends Store {
  @override
  Future<String?> ownerToken() async => null;
  @override
  Future<List<Map<String, dynamic>>> orders() async => [];
}

Api fake(Map<String, Object> replies) => Api(
      base: 'http://printly.test',
      client: MockClient((request) async => http.Response(jsonEncode(replies[request.url.path] ?? {'error': 'missing'}), replies.containsKey(request.url.path) ? 200 : 404)),
    );

void main() {
  test('a scanned QR gives only the shop, whatever address it names', () {
    expect(shopSlug('https://printly.pk/p/campus-copy'), 'campus-copy');
    expect(shopSlug('http://evil.example/p/campus-copy?x=1'), 'campus-copy');
    expect(shopSlug('Campus-Copy'), 'campus-copy');
    expect(shopSlug('https://evil.example/steal'), isNull);
    expect(shopSlug('WIFI:S:shop;P:123;;'), isNull);
  });

  test('only a Pakistani mobile number gets a WhatsApp button', () {
    expect(whatsappNumber('0300-1234567'), '923001234567');
    expect(whatsappNumber('+92 300 1234567'), '923001234567');
    expect(whatsappNumber('042 35761234'), isNull);
    expect(whatsappNumber(''), isNull);
  });

  testWidgets('a paid order offers to report a problem and to reach the shop', (tester) async {
    final api = fake({
      '/api/public/order': {'status': 'completed', 'collectionCode': 'AB23', 'totalPaisa': 3000, 'payState': 'paid', 'shop': {'name': 'Campus Copy', 'phone': '0300 1234567'}, 'transferDetails': null, 'problem': null, 'canReport': true},
    });
    await tester.pumpWidget(MaterialApp(home: TrackScreen(api: api, token: 't')));
    await tester.pumpAndSettle();
    expect(find.text('Something went wrong?'), findsOneWidget);
    expect(find.text('WhatsApp'), findsOneWidget);
    expect(find.text('Call the shop'), findsOneWidget);
  });

  test('money is shown in rupees', () {
    expect(rupees(3000), 'Rs 30');
    expect(rupees(1250), 'Rs 12.50');
  });

  test("a server error carries the server's own words", () async {
    expect(() => fake({}).call('/public/order'), throwsA(isA<ApiError>().having((e) => e.message, 'message', 'missing')));
  });

  testWidgets('a closed shop says why and offers no upload', (tester) async {
    final api = fake({
      '/api/public/shops/campus-copy': {'name': 'Campus Copy', 'open': false, 'reason': 'The shop is closed right now.', 'services': {'paper': []}, 'payments': {'cash': true, 'transfer': false}},
    });
    await tester.pumpWidget(MaterialApp(home: ShopScreen(api: api, store: MemoryStore(), slug: 'campus-copy')));
    await tester.pumpAndSettle();
    expect(find.text('The shop is closed right now.'), findsOneWidget);
    expect(find.text('Choose files'), findsNothing);
  });

  testWidgets('tracking shows the collection code and amount on a small phone', (tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final api = fake({
      '/api/public/order': {'status': 'completed', 'collectionCode': 'AB23', 'totalPaisa': 3000, 'payState': 'paid', 'shop': {'name': 'Campus Copy'}, 'transferDetails': null},
    });
    await tester.pumpWidget(MaterialApp(home: TrackScreen(api: api, token: 't')));
    await tester.pumpAndSettle();
    expect(find.text('AB23'), findsOneWidget);
    expect(find.text('Rs 30'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
