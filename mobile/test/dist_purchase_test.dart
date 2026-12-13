import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mavin_business/core/api.dart';
import 'package:mavin_business/core/app_state.dart';
import 'package:mavin_business/core/dist.dart';
import 'package:mavin_business/core/local_store.dart';
import 'package:mavin_business/core/models.dart';
import 'package:mavin_business/main.dart';
import 'package:mavin_business/ui/dist_purchase_screen.dart';
import 'package:mavin_business/ui/theme.dart';
import 'package:material_ui/material_ui.dart';

const catalog = {
  'can': {'purchases.create': true, 'purchases.edit_price': true, 'purchases.discount': true, 'purchases.edit_tax': true, 'payments.receive': true, 'catalog.manage': true},
  'companies': [{'id': 'co1', 'name': 'Getz Pharma', 'code': 'GTZ'}],
  'products': [
    {'id': 'p1', 'code': 'RSK', 'barcode': '8961101', 'name': 'Risek 20', 'company': 'Getz Pharma', 'unit': 'box', 'cost': 450, 'stock': 3},
  ],
};

/// A fake MAVIN.pk: it can be unreachable, and remembers each purchase by its id.
class Fake {
  bool down = false;
  int? refuse;
  final posted = <String, Map<String, dynamic>>{};
  int sends = 0;

  MockClient get client => MockClient((req) async {
        if (down) throw http.ClientException('no network');
        if (req.method == 'GET') return http.Response(jsonEncode(catalog), 200);
        final body = jsonDecode(req.body) as Map<String, dynamic>;
        if (body['action'] == 'preview') return http.Response(jsonEncode({'owed': 900}), 200);
        sends++;
        if (refuse != null) return http.Response(jsonEncode({'error': 'Refused by the server.'}), refuse!);
        posted.putIfAbsent(body['clientId'] as String, () => body['input'] as Map<String, dynamic>);
        return http.Response(jsonEncode({'no': posted.length, 'total': 900}), 200);
      });
}

PurchaseDraft draft() => PurchaseDraft(supplierId: 'co1', supplierName: 'Getz Pharma', lines: [DraftLine(productId: 'p1', name: 'Risek 20', qty: '2', cost: '450')]);

void main() {
  test('a barcode held in view counts once, again only after it has left', () {
    final gate = ScanGate();
    final t = DateTime(2026, 12, 8, 9);
    expect(gate.accept('a', t), isTrue);
    for (var ms = 100; ms <= 5000; ms += 100) {
      expect(gate.accept('a', t.add(Duration(milliseconds: ms))), isFalse);
    }
    // Two codes in view at once do not take turns being new.
    expect(gate.accept('b', t.add(const Duration(milliseconds: 5100))), isTrue);
    expect(gate.accept('a', t.add(const Duration(milliseconds: 5200))), isFalse);
    expect(gate.accept('a', t.add(const Duration(seconds: 8))), isTrue);
  });

  test('scanning the same product raises its quantity and keeps its other values', () {
    final p = DistCatalog.fromJson(catalog).byCode('8961101')!;
    final d = PurchaseDraft();
    d.scanned(p).discPct = '5';
    d.scanned(p);
    expect([d.lines.length, d.lines.single.qty, d.lines.single.discPct, d.lines.single.cost], [1, '2', '5', '450']);
    // A line with a batch is a particular lot: the next scan starts another line.
    d.lines.single.batch = 'B1';
    d.scanned(p);
    expect(d.lines.length, 2);
  });

  test('a purchase saved without internet is sent once when the connection is back, even after a restart', () async {
    final server = Fake()..down = true;
    final store = MemoryStore();
    final api = Api(client: server.client)..token = 'tok';
    final q = PurchaseQueue(store, api);
    await q.add(draft());
    await q.send();
    expect((await q.items()).single.state, SendState.pending);

    // The app is closed and opened again.
    server.down = false;
    final again = PurchaseQueue(store, api);
    await Future.wait([again.send(), again.send()]);
    await again.send();
    expect((await again.items()).single.state, SendState.synced);
    expect(server.sends, 1);
    expect(server.posted.length, 1);
  });

  test('a refused purchase is kept and marked; a server fault leaves it pending', () async {
    final server = Fake()..refuse = 503;
    final q = PurchaseQueue(MemoryStore(), Api(client: server.client)..token = 'tok');
    final one = await q.add(draft());
    await q.send();
    expect(one.state, SendState.pending);
    server.refuse = 409;
    await q.send();
    expect([one.state, one.error], [SendState.conflict, 'Refused by the server.']);
    server.refuse = 403;
    await q.retry(one);
    expect(one.state, SendState.failed);
  });

  testWidgets('scan, close the app, reopen without internet, save, then send', (t) async {
    t.view.physicalSize = const Size(1080, 2400);
    t.view.devicePixelRatio = 3;
    addTearDown(t.view.reset);
    final server = Fake();
    final stores = <String, MemoryStore>{};
    final state = AppState(api: Api(client: server.client)..token = 'tok', stores: (s) => stores.putIfAbsent(s, MemoryStore.new))
      ..boot = Bootstrap.fromJson({'user': {'id': 'u1', 'role': 'owner'}, 'business': {'id': 't1', 'type': 'distributor'}, 'sections': []});
    late void Function(String) detect;
    Widget app() => AppScope(
          state: state,
          child: MaterialApp(
            theme: mavinTheme(),
            home: DistPurchaseScreen(camera: (d) {
              detect = d;
              return const SizedBox.expand();
            }),
          ),
        );
    await t.pumpWidget(app());
    await t.pumpAndSettle();

    await t.tap(find.text('Choose company (supplier)'));
    await t.pumpAndSettle();
    await t.tap(find.text('Getz Pharma').last);
    await t.pumpAndSettle();

    await t.tap(find.text('Scan'));
    await t.pumpAndSettle();
    detect('8961101');
    detect('8961101'); // the next camera frame
    await t.pumpAndSettle();
    expect(find.text('Risek 20: 1 box'), findsOneWidget);
    await t.tap(find.text('Done'));
    await t.pump(const Duration(seconds: 1));
    await t.pumpAndSettle();
    expect(find.text('1 line(s)'), findsOneWidget);

    // The app is closed before saving: the purchase is still there.
    await t.pumpWidget(const SizedBox());
    server.down = true;
    await t.pumpWidget(app());
    await t.pumpAndSettle();
    expect(find.text('Your unfinished purchase is back.'), findsOneWidget);

    await t.tap(find.text('Save purchase'));
    await t.pumpAndSettle();
    expect(find.text('Waiting to be sent'), findsOneWidget);
    expect(server.posted, isEmpty);

    server.down = false;
    await t.pump(const Duration(seconds: 5)); // the message goes away
    await t.pumpAndSettle();
    await t.tap(find.text('Send now'));
    await t.pumpAndSettle();
    expect(server.posted.length, 1);
    expect(find.text('Purchase #1 saved'), findsOneWidget);
  });

  testWidgets('a photo of the company bill: matched from the list on the phone, works without internet, then in the draft', (t) async {
    t.view.physicalSize = const Size(1080, 2600);
    t.view.devicePixelRatio = 3;
    addTearDown(t.view.reset);
    final server = Fake();
    final stores = <String, MemoryStore>{};
    final state = AppState(api: Api(client: server.client)..token = 'tok', stores: (s) => stores.putIfAbsent(s, MemoryStore.new))
      ..boot = Bootstrap.fromJson({'user': {'id': 'u1', 'role': 'owner'}, 'business': {'id': 't1', 'type': 'distributor'}, 'sections': []});
    await t.pumpWidget(AppScope(
      state: state,
      child: MaterialApp(theme: mavinTheme(), home: const DistPurchaseScreen(billRows: ['Risek 20 12 430 5160 RK77 06/2028'])),
    ));
    await t.pumpAndSettle();
    server.down = true;
    await t.tap(find.text("Add from a photo of the supplier's bill"));
    await t.pumpAndSettle();
    expect(find.text('Matched'), findsOneWidget);
    await t.tap(find.text('Add 1 product to purchase'));
    await t.pumpAndSettle();
    final line = (await state.localStore.read('purchase_draft'))!['lines'][0] as Map;
    expect([line['productId'], line['qty'], line['cost'], line['batch'], line['expiry']], ['p1', '12', '430', 'RK77', '2028-06-30']);
  });
}
