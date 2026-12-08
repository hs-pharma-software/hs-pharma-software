import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mavin_business/core/api.dart';
import 'package:mavin_business/core/app_state.dart';
import 'package:mavin_business/core/models.dart';
import 'package:mavin_business/main.dart';
import 'package:mavin_business/ui/home_screen.dart';
import 'package:mavin_business/ui/more_screen.dart';
import 'package:mavin_business/ui/theme.dart';
import 'package:material_ui/material_ui.dart';

const _long = 'Al-Hadayat Medical and General Store (Wholesale Division)';

Bootstrap boot() => Bootstrap.fromJson({
      'user': {'name': 'Owner', 'role': 'owner'},
      'business': {'name': _long, 'type': 'retail_pharmacy', 'typeLabel': 'Retail Pharmacy'},
      'sections': [
        {'key': 'dashboard', 'label': 'Dashboard', 'path': '/dashboard', 'children': []},
        {'key': 'invoices', 'label': 'Invoices', 'path': '/invoices', 'children': [
          {'label': 'Invoice Details', 'path': '/invoices'},
          {'label': 'Invoice Returns', 'path': '/invoices/returns'},
        ]},
        {'key': 'purchase', 'label': 'Purchase', 'path': '/purchases', 'children': [
          {'label': 'Purchase Returns', 'path': '/purchases/returns'},
        ]},
      ],
    });

MockClient server() => MockClient((req) async {
      if (req.url.path == '/api/app/dashboard/') {
        return http.Response(jsonEncode({
          'today': '2026-12-08',
          'summary': {'sales': 98765432, 'invoiceCount': 1234, 'expenses': 5000000, 'cashIn': 87654321, 'cashOut': 76543210},
          'totals': {'receivable': 123456789, 'payable': 98765432, 'products': 76000, 'customers': 4000, 'suppliers': 300},
          'recent': [], 'lowStock': [], 'expiring': [], 'topSelling': [],
        }), 200);
      }
      return http.Response(jsonEncode({'error': 'not in this test'}), 404);
    });

/// Small phone, large phone, phone sideways, tablet (logical pixels).
const sizes = [Size(320, 568), Size(412, 915), Size(915, 412), Size(800, 1280)];

Future<void> show(WidgetTester t, Size size, double textScale, Widget page) async {
  t.view.physicalSize = size;
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.reset);
  final state = AppState(api: Api(client: server())..token = 'tok')..boot = boot();
  await t.pumpWidget(AppScope(
    state: state,
    child: MaterialApp(
      theme: mavinTheme(),
      builder: (c, child) => MediaQuery(data: MediaQuery.of(c).copyWith(textScaler: TextScaler.linear(textScale)), child: child!),
      home: Scaffold(body: page),
    ),
  ));
  await t.pumpAndSettle();
}

void main() {
  for (final size in sizes) {
    for (final scale in [1.0, 1.6]) {
      testWidgets('Home fits ${size.width.toInt()}x${size.height.toInt()} at text size $scale', (t) async {
        await show(t, size, scale, HomeScreen(onNewInvoice: () {}, onNewPurchase: () {}));
        expect(find.text('Today\'s Sales'), findsOneWidget);
        // Scrolls to the end: a card that overflows fails the test when it is laid out.
        await t.fling(find.byType(ListView).first, const Offset(0, -4000), 8000);
        await t.pumpAndSettle();
        expect(t.takeException(), isNull);
      });
    }
  }

  testWidgets('the menu search finds a page by section and name, and clears', (t) async {
    await show(t, const Size(412, 915), 1, const MoreScreen(tabbed: {'home', 'more'}));
    await t.enterText(find.widgetWithText(TextField, 'Search menu'), 'purch ret');
    await t.pumpAndSettle();
    expect(find.text('Purchase Returns'), findsOneWidget);
    expect(find.text('Invoice Returns'), findsNothing);

    await t.enterText(find.byType(TextField), 'zzzz');
    await t.pumpAndSettle();
    expect(find.text('No page has that name.'), findsOneWidget);

    await t.tap(find.byTooltip('Clear search'));
    await t.pumpAndSettle();
    expect(find.text('Invoices'), findsOneWidget);
  });
}
