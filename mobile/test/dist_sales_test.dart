import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mavin_business/core/api.dart';
import 'package:mavin_business/core/app_state.dart';
import 'package:mavin_business/core/dist.dart';
import 'package:mavin_business/core/dist_sales.dart';
import 'package:mavin_business/core/local_store.dart';
import 'package:mavin_business/core/models.dart';
import 'package:mavin_business/main.dart';
import 'package:mavin_business/ui/dist_bookings_screen.dart';
import 'package:mavin_business/ui/dist_order_screen.dart';
import 'package:mavin_business/ui/dist_pdf.dart';
import 'package:mavin_business/ui/dist_sales_screen.dart';
import 'package:mavin_business/ui/theme.dart';
import 'package:material_ui/material_ui.dart';

const _shop = 'Al-Hadayat Medical and General Store (Wholesale Division), Main Bazaar';

const catalog = {
  'can': {'invoices.create': true, 'invoices.discount': true, 'invoices.edit_price': true, 'invoices.edit_wht_rate': true, 'payments.receive': true, 'bookings.create': true, 'bookings.submit': true},
  'salesman': null,
  'location': {'requiredForBooking': true, 'atCustomer': false},
  'customers': [{'id': 'c1', 'code': 'C1', 'name': _shop, 'mobile': '03001234567'}],
  'products': [{'id': 'p1', 'code': 'RSK', 'barcode': '8961101', 'name': 'Risek Insta Sachet 20mg (Getz) 10x10', 'company': 'Getz', 'companyId': 'co1', 'unit': 'box', 'price': 450, 'stock': 30}],
  'schemes': [{'productId': 'p1', 'minQty': 10, 'bonusQty': 1, 'extraPct': 0}],
};

const doc = {
  'doc': {
    'id': 'd1', 'type': 'sale', 'no': 7, 'date': '2026-12-08', 'party': _shop, 'address': 'Main Bazaar', 'ntn': '1234567', 'mobile': '03001234567', 'gross': 123456789.5, 'discount': 100, 'tax': 18,
    'goods': 123456707.5, 'whtSection': '236H', 'whtRate': 0.5, 'whtBase': 1000, 'whtStatus': 'filer', 'wht': 5, 'payable': 123456712.5, 'paid': 12, 'balance': 123456700.5,
  },
  'items': [{'id': 'i1', 'name': 'Risek Insta Sachet 20mg (Getz) 10x10', 'unit': 'box', 'qty': 10, 'bonus': 1, 'price': 450, 'discount': 100, 'tax': 18, 'total': 4418, 'batch': 'B1', 'expiry': '2028-01-31', 'returnable': 10}],
  'can': {'pay': true, 'return': true, 'deliver': true},
};

const booking = {
  'booking': {'id': 'b1', 'no': 3, 'date': '2026-12-08', 'status': 'pending_approval', 'total': 4500, 'party': _shop, 'address': 'Main Bazaar', 'mobile': '03001234567', 'lat': 30.1, 'lng': 71.4, 'distance': 12, 'invoiceId': null},
  'items': [{'name': 'Risek Insta Sachet 20mg (Getz) 10x10', 'unit': 'box', 'qty': 10, 'bonus': 1, 'price': 450, 'discount': 0, 'total': 4500}],
  'events': [{'at': '2026-12-08T08:00:00Z', 'to': 'pending_approval', 'by': 'Ali Raza', 'note': null}],
  'can': {'bookings.approve': true, 'cancel': true},
};

/// A fake MAVIN.pk: it can be unreachable, and remembers each document by its id.
class Fake {
  bool down = false;
  int? refuse;
  String? submitError;
  final posted = <String, Map<String, dynamic>>{};
  final sent = <Map<String, dynamic>>[];

  MockClient get client => MockClient((req) async {
        if (down) throw http.ClientException('no network');
        http.Response ok(Object body) => http.Response(jsonEncode(body), 200);
        if (req.method == 'GET') {
          return switch (req.url.queryParameters['what']) {
            'sales' => ok(catalog),
            'docs' => ok({'rows': [{'id': 'd1', 'no': 7, 'date': '2026-12-08', 'party': _shop, 'total': 123456712.5, 'balance': 123456700.5}]}),
            'doc' => ok(doc),
            'bookings' => ok({'rows': [{'id': 'b1', 'no': 3, 'date': '2026-12-08', 'party': _shop, 'salesman': 'Ali Raza', 'total': 123456712, 'status': 'pending_approval'}]}),
            'booking' => ok(booking),
            'deliveries' => ok({'can': true, 'rows': [{'id': 'd1', 'no': 7, 'party': _shop, 'address': 'Main Bazaar', 'mobile': '03001234567', 'booking': 3, 'payable': 123456712.5, 'balance': 100, 'status': 'collected'}]}),
            _ => http.Response('{}', 404),
          };
        }
        final body = jsonDecode(req.body) as Map<String, dynamic>;
        if ('${body['action']}'.endsWith('-preview')) {
          return ok({'gross': 900, 'discount': 0, 'tax': 0, 'goods': 900, 'wht': 0, 'rate': 0, 'payable': 900, 'lines': [{'productId': 'p1', 'bonus': 0, 'total': 900, 'stock': 30, 'short': false}]});
        }
        sent.add(body);
        if (refuse != null) return http.Response(jsonEncode({'error': 'Only 3 box in stock.'}), refuse!);
        posted.putIfAbsent(body['clientId'] as String, () => body);
        return ok({'id': body['clientId'], 'no': posted.length, 'total': 900, 'submitError': ?submitError});
      });
}

OrderDraft draft(OrderKind kind) => OrderDraft(kind: kind, customerId: 'c1', customerName: 'City Store', lines: [OrderLine(productId: 'p1', name: 'Risek', qty: '2')]);

void main() {
  test('blank rate, bonus and extra % are left to the server', () {
    expect(draft(OrderKind.sale).toInput()['lines'], [{'productId': 'p1', 'qty': 2.0}]);
    final d = draft(OrderKind.sale);
    d.lines.single
      ..bonus = '0'
      ..price = '440';
    expect((d.toInput()['lines'] as List).single, {'productId': 'p1', 'qty': 2.0, 'bonusQty': 0.0, 'price': 440.0});
    expect(d.request['action'], 'sale');
    expect(draft(OrderKind.booking).request, containsPair('submit', false));
  });

  test('an order made without internet is kept and posted once when it returns', () async {
    final fake = Fake()..down = true;
    final store = MemoryStore();
    final api = Api(client: fake.client)..token = 't';
    final q = await OrderQueue(store, api).add(draft(OrderKind.sale));
    await OrderQueue(store, api).send();
    fake.down = false;
    // The app was closed in between: a new queue reads what was kept.
    final queue = OrderQueue(store, api);
    await queue.send();
    await queue.send();
    final kept = (await queue.items()).single;
    expect([kept.state, kept.docId, fake.sent.length], [SendState.synced, q.draft.clientId, 1]);
  });

  test('a booking saved but not submitted says why; a refused invoice can be corrected', () async {
    final fake = Fake()..submitError = 'Location sharing is off.';
    final queue = OrderQueue(MemoryStore(), Api(client: fake.client)..token = 't');
    final b = await queue.add(draft(OrderKind.booking)..submit = true);
    await queue.send();
    expect([b.state, b.note], [SendState.synced, 'Location sharing is off.']);
    fake.refuse = 409;
    final s = await queue.add(draft(OrderKind.sale));
    await queue.send();
    expect([s.state, s.error], [SendState.conflict, 'Only 3 box in stock.']);
  });

  test('a purchase queued by the previous version is still read', () async {
    final store = MemoryStore();
    await store.write('purchase_queue', {'items': [{'draft': {'clientId': 'x', 'supplierId': 'co1', 'lines': []}, 'at': '2026-12-08T10:00:00', 'state': 'pending', 'error': null, 'docNo': null, 'total': null}]});
    final q = (await PurchaseQueue(store, Api(client: Fake().client)).items()).single;
    expect([q.draft.clientId, q.state], ['x', SendState.pending]);
  });

  test('a payment with an unknown outcome is sent again with the same id; a refused one is dropped', () async {
    final fake = Fake()..down = true;
    final one = OneSend(MemoryStore(), Api(client: fake.client)..token = 't', 'payment.d1');
    await expectLater(one.send('payment', {'amount': 5}), throwsA(isA<ApiException>()));
    final id = (await one.unfinished())!['clientId'];
    fake.down = false;
    await one.send('payment', {'amount': 999});
    expect([fake.sent.single['clientId'], fake.sent.single['input'], await one.unfinished()], [id, {'amount': 5}, null]);
    fake.refuse = 400;
    await expectLater(one.send('payment', {'amount': 1}), throwsA(isA<ApiException>()));
    expect(await one.unfinished(), isNull);
  });

  test('the invoice becomes a PDF', () async {
    final bytes = await distDocPdf('MAVIN Distributors', Map<String, dynamic>.from(doc['doc'] as Map), [for (final i in doc['items'] as List) Map<String, dynamic>.from(i as Map)]);
    expect(utf8.decode(bytes.take(4).toList()), '%PDF');
  });

  Future<AppState> show(WidgetTester t, Fake fake, Widget page, {Size size = const Size(320, 568), double scale = 1.6}) async {
    t.view.physicalSize = size;
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    final state = AppState(api: Api(client: fake.client)..token = 't', stores: (_) => MemoryStore())
      ..boot = Bootstrap.fromJson({'user': {'id': 'u', 'name': 'Owner', 'role': 'owner'}, 'business': {'id': 'b', 'name': 'Dist', 'type': 'distributor', 'typeLabel': 'Distributor'}, 'sections': []});
    await t.pumpWidget(AppScope(
      state: state,
      child: MaterialApp(
        theme: mavinTheme(),
        builder: (c, child) => MediaQuery(data: MediaQuery.of(c).copyWith(textScaler: TextScaler.linear(scale)), child: child!),
        home: page,
      ),
    ));
    await t.pumpAndSettle();
    return state;
  }

  /// Scrolls to the end: a card that overflows fails the test when it is laid out.
  Future<void> toEnd(WidgetTester t) async {
    await t.fling(find.byType(ListView).first, const Offset(0, -4000), 8000);
    await t.pumpAndSettle();
    expect(t.takeException(), isNull);
  }

  for (final (name, page) in <(String, Widget)>[
    ('sales list', const DistSalesScreen()),
    ('invoice', const DistDocScreen(id: 'd1')),
    ('bookings list', const DistBookingsScreen()),
    ('booking', const DistBookingScreen(id: 'b1')),
  ]) {
    testWidgets('$name fits a small phone with large text', (t) async {
      await show(t, Fake(), page);
      expect(find.textContaining('Al-Hadayat'), findsWidgets);
      await toEnd(t);
    });
  }

  testWidgets('deliveries fit and offer the supply person the next steps', (t) async {
    await show(t, Fake(), const DistBookingsScreen());
    await t.tap(find.text('Deliveries'));
    await t.pumpAndSettle();
    expect(find.text('Delivered'), findsOneWidget);
    expect(find.text('All came back'), findsOneWidget);
    expect(t.takeException(), isNull);
  });

  testWidgets('payment and return sheets fit a small phone', (t) async {
    await show(t, Fake(), const DistDocScreen(id: 'd1'));
    for (final (button, inside) in [('Receive payment', 'Save payment'), ('Return items', 'Save return')]) {
      await t.scrollUntilVisible(find.text(button), 200, scrollable: find.byType(Scrollable).first);
      await t.ensureVisible(find.text(button));
      await t.pumpAndSettle();
      await t.tap(find.text(button));
      await t.pumpAndSettle();
      expect(find.text(inside), findsOneWidget);
      expect(t.takeException(), isNull);
      Navigator.pop(t.element(find.text(inside)));
      await t.pumpAndSettle();
    }
  });

  testWidgets('a new invoice: customer, product by barcode, server total, save', (t) async {
    final fake = Fake();
    await show(t, fake, const DistOrderScreen(kind: OrderKind.sale), size: const Size(412, 915), scale: 1);
    await t.tap(find.text('Choose customer'));
    await t.pumpAndSettle();
    await t.tap(find.textContaining('Al-Hadayat'));
    await t.pumpAndSettle();
    await t.enterText(find.widgetWithText(TextField, 'Product name, code or barcode'), '8961101');
    await t.testTextInput.receiveAction(TextInputAction.search);
    await t.pumpAndSettle();
    expect(find.text('Scheme: 10+1 free'), findsOneWidget);
    await t.enterText(find.widgetWithText(TextFormField, 'Quantity'), '2');
    await t.pump(const Duration(milliseconds: 600));
    await t.pumpAndSettle();
    expect(find.text('Rs 900'), findsWidgets);
    await t.tap(find.text('Save invoice'));
    await t.pumpAndSettle();
    expect(fake.sent.single['action'], 'sale');
    expect((fake.sent.single['input'] as Map)['lines'], [{'productId': 'p1', 'qty': 2}]);
    expect(find.textContaining('Saved as invoice #1'), findsOneWidget);
  });

  testWidgets('a booking screen fits a small phone with large text', (t) async {
    final state = await show(t, Fake(), const DistOrderScreen(kind: OrderKind.booking));
    await t.enterText(find.byType(TextField).first, 'risek');
    await t.pumpAndSettle();
    await t.ensureVisible(find.byIcon(Icons.add_circle_outline_rounded));
    await t.pumpAndSettle();
    await t.tap(find.byIcon(Icons.add_circle_outline_rounded));
    await t.pumpAndSettle();
    expect(find.text('Submit'), findsOneWidget);
    expect(t.takeException(), isNull);
    expect(await state.localStore.read('booking_draft'), isNotNull);
  });
}
