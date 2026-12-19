import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mavin_business/core/api.dart';
import 'package:mavin_business/core/app_state.dart';
import 'package:mavin_business/main.dart';
import 'package:mavin_business/ui/add_product_screen.dart';
import 'package:mavin_business/ui/products_screen.dart';
import 'package:mavin_business/ui/theme.dart';
import 'package:material_ui/material_ui.dart';

Widget _wrap(AppState state, Widget Function(void Function(String)) cam) => AddProductScreen(camera: cam);

void main() {
  testWidgets('Products: the Add Product button opens the form, a scanned code fills the barcode, and Save sends the product', (t) async {
    t.view.physicalSize = const Size(1080, 2400);
    t.view.devicePixelRatio = 3;
    addTearDown(t.view.reset);
    final seen = <http.Request>[];
    final added = <Map<String, dynamic>>[];
    final client = MockClient((req) async {
      seen.add(req);
      if (req.url.path == '/api/app/products/' && req.method == 'POST') {
        final b = jsonDecode(req.body) as Map<String, dynamic>;
        added.add(b);
        return http.Response(jsonEncode({'row': {'id': 'n1', 'name': b['name'], 'barcode': b['barcode'], 'qty': b['qty'], 'salePrice': b['salePrice'], 'packing': 1, 'unit': 'PCS'}}), 200);
      }
      if (req.url.path == '/api/app/products/' && req.url.queryParameters['options'] != null) {
        return http.Response(jsonEncode({'units': [{'id': 'u1', 'name': 'PCS'}, {'id': 'u2', 'name': 'Box'}], 'classes': null, 'purchaseRate': true}), 200);
      }
      if (req.url.path == '/api/app/products/') {
        final q = req.url.queryParameters['q'] ?? '';
        final rows = added.isEmpty || !'Disprin'.toLowerCase().contains(q.toLowerCase()) ? <Map<String, dynamic>>[] : [{'id': 'n1', 'name': 'Disprin', 'barcode': '8961234500011', 'qty': 40, 'salePrice': 12, 'packing': 1}];
        return http.Response(jsonEncode({'rows': rows, 'offset': 0, 'nextOffset': null}), 200);
      }
      return http.Response(jsonEncode({'error': 'not in this test'}), 404);
    });
    final state = AppState(api: Api(client: client)..token = 'tok');
    await t.pumpWidget(AppScope(state: state, child: MaterialApp(theme: mavinTheme(), home: const Scaffold(body: ProductsScreen()))));
    await t.pumpAndSettle();

    expect(find.text('Add Product'), findsOneWidget, reason: 'the button on the Products screen');
    await t.tap(find.text('Add Product'));
    await t.pumpAndSettle();
    expect(find.text('Barcode or QR code'.toUpperCase()), findsOneWidget);
    expect(find.byTooltip('Scan barcode or QR code'), findsOneWidget);

    // Saving with no name is refused on the screen.
    await t.tap(find.text('Save product'));
    await t.pumpAndSettle();
    expect(find.text('Enter the product name.'), findsOneWidget);
    expect(added, isEmpty);

    await t.enterText(find.widgetWithText(TextField, 'Barcode (optional)'), '8961234500011');
    await t.enterText(find.widgetWithText(TextField, 'Product name *'), 'Disprin');
    await t.enterText(find.widgetWithText(TextField, 'Sale price'), '12');
    await t.enterText(find.widgetWithText(TextField, 'Quantity'), '40');
    await t.tap(find.text('Save product'));
    await t.pumpAndSettle();

    expect(added.single['name'], 'Disprin');
    expect(added.single['barcode'], '8961234500011');
    expect(added.single['unitId'], 'u1');
    expect(added.single['salePrice'], 12);
    expect(added.single['qty'], 40);
    // Back on Products, the new product is shown.
    expect(find.text('Added Disprin'), findsOneWidget);
    expect(find.text('Disprin'), findsWidgets);
  });

  testWidgets('a code read by the camera becomes the barcode and the camera closes', (t) async {
    t.view.physicalSize = const Size(1080, 2400);
    t.view.devicePixelRatio = 3;
    addTearDown(t.view.reset);
    final client = MockClient((req) async => http.Response(jsonEncode({'units': [{'id': 'u1', 'name': 'PCS'}], 'classes': null, 'purchaseRate': true}), 200));
    final state = AppState(api: Api(client: client)..token = 'tok');
    late void Function(String) detect;
    const code = 'https://shop.example/p/abc';
    await t.pumpWidget(AppScope(
      state: state,
      child: MaterialApp(
        theme: mavinTheme(),
        home: Builder(builder: (context) => Scaffold(body: Center(child: FilledButton(onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => _wrap(state, (d) {
          detect = d;
          return const SizedBox.expand();
        }))), child: const Text('open'))))),
      ),
    ));
    await t.tap(find.text('open'));
    await t.pumpAndSettle();
    await t.tap(find.byTooltip('Scan barcode or QR code'));
    await t.pumpAndSettle();
    detect(code);
    await t.pumpAndSettle();
    expect(find.widgetWithText(TextField, code), findsOneWidget);
  });
}
