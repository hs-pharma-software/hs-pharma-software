import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mavin_business/core/api.dart';
import 'package:mavin_business/core/app_state.dart';
import 'package:mavin_business/core/local_store.dart';
import 'package:mavin_business/core/models.dart';
import 'package:mavin_business/core/rest.dart';
import 'package:mavin_business/main.dart';
import 'package:mavin_business/ui/rest_floor_screen.dart';
import 'package:mavin_business/ui/rest_invoices_screen.dart';
import 'package:mavin_business/ui/rest_kitchen_screen.dart';
import 'package:mavin_business/ui/rest_menu_screen.dart';
import 'package:mavin_business/ui/rest_order_screen.dart';
import 'package:mavin_business/ui/rest_pay_screen.dart';
import 'package:mavin_business/ui/rest_pdf.dart';
import 'package:mavin_business/ui/rest_receipt_screen.dart';
import 'package:mavin_business/ui/theme.dart';
import 'package:material_ui/material_ui.dart';

const _dish = 'Chicken Tikka Karahi with Butter Naan and Raita (Family)';

const floor = {
  'can': {'order': true, 'discount': true, 'void': true, 'refund': true},
  'taxConfigured': false,
  'tables': [
    {'id': 't1', 'name': 'Family Hall 12', 'area': 'Family Hall', 'capacity': 6, 'status': 'bill_requested', 'orderId': 'o1', 'orderNo': 1234, 'openedAt': '2026-12-09T08:00:00Z'},
    {'id': 't2', 'name': '2', 'area': 'Family Hall', 'capacity': 4, 'status': 'available', 'orderId': null, 'orderNo': null, 'openedAt': null},
  ],
  'others': [{'id': 'o2', 'no': 9, 'type': 'delivery', 'table': null, 'status': 'open', 'openedAt': '2026-12-09T08:00:00Z', 'customer': 'Muhammad Abdullah Khan'}],
};

const menu = {
  'categories': [{'id': 'c1', 'name': 'Karahi and Handi'}],
  'items': [
    {'id': 'm1', 'code': 'KRH', 'name': _dish, 'categoryId': 'c1', 'price': 123456, 'takeawayPrice': null, 'variants': [{'name': 'Full', 'price': 200000}], 'modifiers': [{'name': 'Extra butter', 'price': 150}]},
    {'id': 'm2', 'code': 'TEA', 'name': 'Tea', 'categoryId': 'c1', 'price': 100, 'takeawayPrice': 90, 'variants': [], 'modifiers': []},
  ],
  'deals': [{'id': 'd1', 'code': 'D1', 'name': 'Family deal', 'price': 4999}],
};

const line = {
  'id': 'i1', 'name': _dish, 'qty': 2, 'price': 123456, 'total': 246912, 'status': 'sent', 'kotNo': 3, 'modifiers': ['Extra butter'], 'notes': 'Less spicy, no green chillies please',
  'cancelReason': null, 'refunded': false, 'refundable': 271603.2, 'parts': <Map<String, Object?>>[],
};

const orderView = {
  'can': {'order': true, 'discount': true, 'void': true, 'refund': true},
  'order': {'id': 'o1', 'no': 1234, 'type': 'dine_in', 'tableId': 't1', 'table': 'Family Hall 12', 'status': 'open', 'paymentStatus': 'unpaid', 'paid': 0, 'total': 0, 'invoiceNo': null, 'openedAt': '2026-12-09T08:00:00Z', 'customerName': null, 'customerPhone': null},
  'lines': [line],
  'running': 246912,
};

const receipt = {
  'business': {'name': 'Al-Hadayat Restaurant and Marquee, Main Bazaar Branch', 'address': 'Main Bazaar', 'phone': '03001234567', 'pntn': '1234567'},
  'credit': false, 'invoiceNo': 55, 'orderNo': 1234, 'at': '2026-12-09T09:00:00Z', 'type': 'dine_in', 'table': '12', 'cashier': 'Ali', 'customer': 'Khan', 'phone': null, 'notes': null,
  'lines': [line], 'gross': 246912, 'discounts': [{'label': 'Offer LUNCH20', 'amount': 20}], 'service': 100, 'tax': 18, 'taxRate': 16, 'total': 247010,
  'payments': [{'method': 'cash', 'amount': 247010}], 'pra': {'no': '12345678901234567890', 'qr': 'https://reg.pra.punjab.gov.pk/x'}, 'praNote': null,
};

/// A fake MAVIN.pk that can be unreachable and remembers what it was sent.
class Fake {
  bool down = false;
  int? refuse;
  final sent = <Map<String, dynamic>>[];

  MockClient get client => MockClient((req) async {
        if (down) throw http.ClientException('no network');
        http.Response ok(Object body) => http.Response(jsonEncode(body), 200);
        if (req.method == 'GET') {
          return switch (req.url.queryParameters['what']) {
            'floor' => ok(floor),
            'menu' => ok(menu),
            'order' => ok(orderView),
            'receipt' => ok(receipt),
            'kitchen' => ok({'tickets': [{'orderId': 'o1', 'kotNo': 3, 'station': 'Kitchen', 'table': 'Family Hall 12', 'type': 'dine_in', 'orderNo': 1234, 'sentAt': '2026-12-09T08:00:00Z', 'items': [{'id': 'i1', 'name': _dish, 'qty': 2, 'status': 'sent', 'modifiers': ['Extra butter'], 'notes': 'Less spicy'}]}]}),
            'invoices' => ok({'can': floor['can'], 'rows': [{'id': 'o1', 'no': 1234, 'invoiceNo': 55, 'type': 'dine_in', 'table': 'Family Hall 12', 'status': 'paid', 'refundOf': null, 'total': 12345678.5, 'at': '2026-12-09T09:00:00Z', 'cashier': 'Muhammad Abdullah', 'pra': 'accepted'}]}),
            _ => http.Response('{}', 404),
          };
        }
        final body = jsonDecode(req.body) as Map<String, dynamic>;
        if (body['action'] == 'bill-preview') {
          return ok({'taxConfigured': true, 'gross': 246912, 'offers': [{'code': 'LUNCH20', 'name': 'Lunch time family discount', 'discount': 20}], 'rejected': [], 'discount': 0, 'service': 100, 'tax': 18, 'taxRate': 16, 'total': 247010, 'paid': 10, 'due': 247000});
        }
        sent.add(body);
        if (refuse != null) return http.Response(jsonEncode({'error': 'Tea is not available.'}), refuse!);
        return ok({...orderView, 'tickets': 1});
      });
}

CartLine tea([int n = 1]) => CartLine(menuItemId: 'm2', name: 'Tea', price: 100, qty: n);

void main() {
  test('the same dish adds up; different notes stay apart', () {
    final cart = Cart(MemoryStore(), 'table.t1')
      ..add(tea())
      ..add(tea(2))
      ..add(CartLine(menuItemId: 'm2', name: 'Tea', price: 100, notes: 'no sugar'));
    expect([cart.lines.length, cart.count, cart.total], [2, 4, 400.0]);
  });

  test('dishes that got no answer are kept and sent again with the same ids', () async {
    final fake = Fake()..down = true;
    final store = MemoryStore();
    final api = Api(client: fake.client)..token = 't';
    const place = OrderPlace(type: 'takeaway');
    final cart = Cart(store, place.key)..add(tea());
    await expectLater(cart.send(api, place, kitchen: true), throwsA(isA<ApiException>()));
    final id = cart.lines.single.id;
    final orderId = cart.orderClientId;

    // The app was closed in between.
    final again = await Cart(store, place.key).load();
    expect([again.lines.single.id, again.lines.single.sent, again.orderClientId], [id, true, orderId]);
    // One more of the same dish is a new line, not a change to the one that may be saved.
    again.add(tea());
    expect(again.lines.length, 2);

    fake.down = false;
    await again.send(api, place, kitchen: true);
    final input = fake.sent.single['input'] as Map;
    expect([(input['order'] as Map)['id'], (input['lines'] as List).first['id'], input['send']], [orderId, id, true]);
    expect([again.lines, await store.read('rest.cart.new.takeaway')], [isEmpty, null]);
  });

  test('a refused dish can be changed again', () async {
    final fake = Fake()..refuse = 409;
    final cart = Cart(MemoryStore(), 'table.t1')..add(tea());
    await expectLater(cart.send(Api(client: fake.client)..token = 't', const OrderPlace(type: 'dine_in', tableId: 't1'), kitchen: false), throwsA(isA<ApiException>()));
    expect(cart.lines.single.sent, false);
  });

  test('the receipt and the kitchen ticket become PDFs', () async {
    final r = jsonDecode(jsonEncode(receipt)) as Map<String, dynamic>;
    expect(utf8.decode((await restReceiptPdf(r, change: 5)).take(4).toList()), '%PDF');
    final ticket = {'kotNo': 3, 'station': 'Kitchen', 'table': null, 'type': 'takeaway', 'orderNo': 4, 'sentAt': null, 'items': [{'qty': 1, 'name': 'Tea', 'modifiers': [], 'notes': null}]};
    expect(utf8.decode((await kitchenTicketPdf(ticket)).take(4).toList()), '%PDF');
  });

  Future<AppState> show(WidgetTester t, Fake fake, Widget page, {Size size = const Size(320, 568), double scale = 1.6}) async {
    t.view.physicalSize = size;
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    final state = AppState(api: Api(client: fake.client)..token = 't', stores: (_) => MemoryStore())
      ..boot = Bootstrap.fromJson({'user': {'id': 'u', 'name': 'Owner', 'role': 'owner'}, 'business': {'id': 'b', 'name': 'Rest', 'type': 'restaurant', 'typeLabel': 'Restaurant'}, 'sections': []});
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

  /// Scrolls to the end: anything that overflows fails the test when it is laid out.
  Future<void> toEnd(WidgetTester t) async {
    await t.fling(find.byType(ListView).last, const Offset(0, -4000), 8000);
    await t.pumpAndSettle();
    expect(t.takeException(), isNull);
  }

  const order = RestOrderScreen(place: OrderPlace(type: 'dine_in', tableId: 't1', tableName: 'Family Hall 12', orderId: 'o1'));
  for (final (name, page) in <(String, Widget)>[
    ('floor', const RestFloorScreen()),
    ('order', order),
    ('kitchen', const RestKitchenScreen()),
    ('invoices', const RestInvoicesScreen()),
    ('receipt', const RestReceiptScreen(orderId: 'o1', change: 50, canRefund: true)),
    ('payment', const RestPayScreen(order: {'id': 'o1', 'no': 1234})),
    ('menu', RestMenuScreen(cart: Cart(MemoryStore(), 'table.t1'), orderType: 'dine_in')),
  ]) {
    for (final (size, scale) in [(const Size(320, 568), 1.6), (const Size(800, 1280), 1.0)]) {
      testWidgets('$name fits ${size.width.toInt()} wide at text size $scale', (t) async {
        await show(t, Fake(), page, size: size, scale: scale);
        expect(t.takeException(), isNull);
        await toEnd(t);
      });
    }
  }

  testWidgets('a dish chosen from the menu is sent to the kitchen', (t) async {
    final fake = Fake();
    await show(t, fake, const RestOrderScreen(place: OrderPlace(type: 'takeaway')), size: const Size(412, 915), scale: 1);
    await t.tap(find.text('Add dishes'));
    await t.pumpAndSettle();
    await t.tap(find.text('Tea'));
    await t.pumpAndSettle();
    await t.tap(find.textContaining('Done · 1 dish · Rs 90'));
    await t.pumpAndSettle();
    await t.tap(find.text('Send to kitchen'));
    await t.pumpAndSettle();
    final input = fake.sent.single['input'] as Map;
    expect([(input['order'] as Map)['type'], (input['lines'] as List).single['menuItemId'], input['send']], ['takeaway', 'm2', true]);
    expect(find.text('Sent to the kitchen'), findsOneWidget);
    expect(find.textContaining('#1234'), findsWidgets);
  });

  testWidgets('size and add-ons sheet fits a small phone', (t) async {
    final cart = Cart(MemoryStore(), 'table.t1');
    await show(t, Fake(), RestMenuScreen(cart: cart, orderType: 'dine_in'));
    await t.tap(find.textContaining('Chicken Tikka'));
    await t.pumpAndSettle();
    expect(t.takeException(), isNull);
    await t.scrollUntilVisible(find.textContaining('Add · '), 120, scrollable: find.descendant(of: find.byType(BottomSheet), matching: find.byType(Scrollable)).first);
    await t.tap(find.textContaining('Add · '));
    await t.pumpAndSettle();
    expect(cart.lines.single.price, 123456);
  });

  testWidgets('the cashier pays the amount due, with what was already received', (t) async {
    final fake = Fake();
    await show(t, fake, const RestPayScreen(order: {'id': 'o1', 'no': 1234}), size: const Size(412, 915), scale: 1);
    await t.tap(find.text('Take payment'));
    await t.pump();
    final input = fake.sent.single['input'] as Map;
    expect([input['paidBefore'], input['payments']], [10, [{'method': 'cash', 'amount': 247000.0}]]);
  });
}
