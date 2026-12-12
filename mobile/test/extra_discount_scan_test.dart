import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mavin_business/core/api.dart';
import 'package:mavin_business/core/app_state.dart';
import 'package:mavin_business/core/models.dart';
import 'package:mavin_business/main.dart';
import 'package:mavin_business/ui/invoice_screen.dart';
import 'package:mavin_business/ui/product_search.dart';
import 'package:material_ui/material_ui.dart';

const _products = [
  {'id': 'p1', 'name': 'Panadol', 'barcode': '8960010000014', 'qty': 48, 'salePrice': 350, 'packing': 1},
  {'id': 'p2', 'name': 'Pantra', 'barcode': '896002', 'qty': 0, 'salePrice': 120, 'packing': 1},
];

MockClient server(List<http.Request> seen) => MockClient((req) async {
      seen.add(req);
      if (req.url.path == '/api/app/products/') {
        final q = req.url.queryParameters['q'] ?? '';
        final rows = _products.where((p) => '${p['name']}'.toLowerCase().contains(q.toLowerCase()) || '${p['barcode']}'.contains(q)).toList();
        return http.Response(jsonEncode({'rows': rows, 'offset': 0, 'nextOffset': null}), 200);
      }
      if (req.url.path == '/api/app/parties/') {
        return http.Response(
            jsonEncode({
              'rows': [
                {'id': 'c1', 'name': 'Ali Traders', 'phone': '0300', 'detail': null, 'extraDiscount': true},
                {'id': 'c2', 'name': 'Bashir Store', 'phone': '0301', 'detail': null, 'extraDiscount': false},
              ]
            }),
            200);
      }
      if (req.url.path == '/api/app/sale/') {
        final lines = (jsonDecode(req.body)['lines'] as List).length;
        return http.Response(jsonEncode({'subtotal': 350, 'discount': 0, 'tax': 0, 'payable': 350, 'balance': 0, 'lines': List.filled(lines, {'total': 350})}), 200);
      }
      return http.Response(jsonEncode({'error': 'not in this test'}), 404);
    });

void main() {
  test('a GS1 QR or Data Matrix is also tried by its GTIN, with and without the leading zero', () {
    expect(scanCandidates(' 896001 '), ['896001']);
    expect(scanCandidates('010896001000001410ABC123'), ['010896001000001410ABC123', '08960010000014', '8960010000014']);
    expect(scanCandidates('(01)08960010000014(17)271231'), ['(01)08960010000014(17)271231', '08960010000014', '8960010000014']);
  });

  testWidgets('invoice: Extra Disc % shows for a customer with Extra Discount on, is sent, and goes away for any other', (t) async {
    t.view.physicalSize = const Size(1080, 2600);
    t.view.devicePixelRatio = 3;
    addTearDown(t.view.reset);
    final seen = <http.Request>[];
    final state = AppState(api: Api(client: server(seen))..token = 'tok');
    await t.pumpWidget(AppScope(state: state, child: const MaterialApp(home: Scaffold(body: InvoiceScreen()))));

    await t.enterText(find.widgetWithText(TextField, 'Type to search...'), 'panadol');
    await t.pump(const Duration(milliseconds: 300));
    await t.pumpAndSettle();
    await t.tap(find.textContaining('Panadol ('));
    await t.pumpAndSettle();
    expect(find.text('EXTRA DISC %'), findsNothing, reason: 'walk-in: no extra discount');

    // A customer who may have it.
    await t.tap(find.text('Walk-in'));
    await t.pumpAndSettle();
    await t.tap(find.text('Ali Traders'));
    await t.pumpAndSettle();
    expect(find.text('EXTRA DISC %'), findsOneWidget);
    final extra = find.descendant(of: find.ancestor(of: find.text('EXTRA DISC %'), matching: find.byType(Column)).first, matching: find.byType(TextField));
    await t.enterText(extra.first, '5');
    await t.pump(const Duration(milliseconds: 500));
    await t.pumpAndSettle();
    final sale = seen.where((r) => r.url.path == '/api/app/sale/').last;
    expect(jsonDecode(sale.body)['customerId'], 'c1');
    expect((jsonDecode(sale.body)['lines'] as List).first['extraPct'], 5);

    // Another customer without it: the field goes and nothing is sent.
    await t.drag(find.byType(Scrollable).first, const Offset(0, 1500));
    await t.pumpAndSettle();
    await t.tap(find.byIcon(Icons.person_search_outlined));
    await t.pumpAndSettle();
    await t.tap(find.text('Bashir Store'));
    await t.pumpAndSettle();
    expect(find.text('EXTRA DISC %'), findsNothing);
    await t.pump(const Duration(milliseconds: 500));
    await t.pumpAndSettle();
    final after = seen.where((r) => r.url.path == '/api/app/sale/').last;
    expect((jsonDecode(after.body)['lines'] as List).first.containsKey('extraPct'), false);
  });

  Future<List<ProductRow>> scan(WidgetTester t, String code, {bool sale = true}) async {
    await t.pumpWidget(const SizedBox());
    final picked = <ProductRow>[];
    final seen = <http.Request>[];
    final search = ProductSearch(api: Api(client: server(seen))..token = 'tok', sale: sale);
    addTearDown(search.dispose);
    await t.pumpWidget(MaterialApp(
      home: Scaffold(
        body: ProductSearchField(
          search: search,
          onPick: picked.add,
          camera: (detected) => TextButton(onPressed: () => detected(code), child: const Text('see code')),
        ),
      ),
    ));
    await t.tap(find.byIcon(Icons.qr_code_scanner_rounded));
    await t.pumpAndSettle();
    await t.tap(find.text('see code'));
    await t.pumpAndSettle();
    return picked;
  }

  testWidgets('scanning a barcode adds its product; a QR holding the GTIN does too', (t) async {
    expect((await scan(t, '8960010000014')).map((p) => p.id), ['p1']);
    expect(find.text('Added: Panadol'), findsOneWidget);
    expect((await scan(t, '010896001000001410ABC')).map((p) => p.id), ['p1']);
  });

  testWidgets('scanning: an unknown code is said; a sale refuses a product with no stock, a purchase takes it', (t) async {
    expect(await scan(t, '000111222'), isEmpty);
    expect(find.text('No product has the barcode 000111222.'), findsOneWidget);
    expect(await scan(t, '896002'), isEmpty);
    expect(find.text('Pantra is out of stock.'), findsOneWidget);
    expect((await scan(t, '896002', sale: false)).map((p) => p.id), ['p2']);
  });
}
