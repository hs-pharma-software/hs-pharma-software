import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mavin_business/core/api.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mavin_business/ui/bill_photo.dart';

void main() {
  test('rows of a photo: lines at one height join left to right', () {
    final rows = rowsOf([
      (text: '85.50', box: const Rect.fromLTWH(300, 100, 50, 20)),
      (text: 'Panadol 500mg', box: const Rect.fromLTWH(10, 102, 150, 20)),
      (text: 'Brufen 400mg', box: const Rect.fromLTWH(10, 160, 150, 20)),
    ]);
    expect(rows, ['Panadol 500mg 85.50', 'Brufen 400mg']);
  });

  testWidgets('review: products are matched by name and strength, the user can remove, and the rest come back', (t) async {
    t.view.physicalSize = const Size(1080, 2600);
    t.view.devicePixelRatio = 3;
    addTearDown(t.view.reset);
    final products = [
      {'id': 'a', 'name': 'Panadol 250mg Tablet', 'qty': 5, 'salePrice': 10, 'packing': 1},
      {'id': 'b', 'name': 'Panadol 500mg Tablet', 'qty': 5, 'salePrice': 12, 'packing': 1},
    ];
    final api = Api(
        client: MockClient((req) async {
          final q = (req.url.queryParameters['q'] ?? '').toLowerCase();
          return http.Response(jsonEncode({'rows': products.where((p) => '${p['name']}'.toLowerCase().contains(q)).toList(), 'nextOffset': null}), 200);
        }))
      ..token = 'tok';
    List<BillLineResult>? got;
    await t.pumpWidget(MaterialApp(
      home: Builder(
        builder: (c) => Scaffold(
          body: TextButton(
            onPressed: () async => got = await Navigator.push<List<BillLineResult>>(
                c, MaterialPageRoute(builder: (_) => BillReviewScreen(api: api, path: '', rows: const ['Panadol 500mg Tab 20 85.50 1710.00 AB1234 12/2027', 'Zyrtec 10mg Tab 5 40 200']))),
            child: const Text('open'),
          ),
        ),
      ),
    ));
    await t.tap(find.text('open'));
    await t.pumpAndSettle();
    expect(find.text('Panadol 500mg Tablet'), findsOneWidget);
    expect(find.text('Matched'), findsOneWidget);
    expect(find.text('Not found'), findsOneWidget);
    // The unmatched one is removed; the other goes back with its figures.
    await t.tap(find.byTooltip('Remove').last);
    await t.pumpAndSettle();
    await t.tap(find.text('Add 1 product to purchase'));
    await t.pumpAndSettle();
    expect(got!.length, 1);
    expect(got!.first.product.id, 'b');
    expect(got!.first.qty, 20);
    expect(got!.first.rate, 85.5);
    expect(got!.first.batch, 'AB1234');
    expect(got!.first.expiry, '2027-12-31');
  });
}
